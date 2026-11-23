import * as path from "path"
import { Effect, Option, Schema } from "effect"
import * as Tool from "./tool"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Watcher } from "@opencode-ai/core/filesystem/watcher"
import { InstanceState } from "@/effect/instance-state"
import { Patch } from "../patch"
import { createTwoFilesPatch, diffLines } from "diff"
import { assertExternalDirectoryEffect } from "./external-directory"
import { Reach } from "./reach"
import { checkpointBefore, linkedLabels, lock, trimDiff } from "./edit"
import { ActionCheckpoint } from "./checkpoint"
import { FileSeen } from "./file-seen"
import { Secrets } from "./secrets"
import { LSP } from "@/lsp/lsp"
import { FSUtil } from "@opencode-ai/core/fs-util"
import DESCRIPTION from "./apply_patch.txt"
import { FileSystem } from "@opencode-ai/core/filesystem"
import { Format } from "../format"
import * as Bom from "@/util/bom"
import { InitBlock } from "../command/init-block"
import { Archive } from "./archive"
import { Autonomy } from "@/permission/autonomy"
import { Session } from "@/session/session"

export const Parameters = Schema.Struct({
  patchText: Schema.String.annotate({ description: "The full patch text that describes all changes to be made" }),
})

export const ApplyPatchTool = Tool.define(
  "apply_patch",
  Effect.gen(function* () {
    const lsp = yield* LSP.Service
    const afs = yield* FSUtil.Service
    const format = yield* Format.Service
    const events = yield* EventV2Bridge.Service
    // Optional, as in `Tool.define`: a tool built on its own for its unit tests has neither, and then deletes as before.
    const sessions = yield* Effect.serviceOption(Session.Service)
    const autonomy = yield* Effect.serviceOption(Autonomy.Service)

    const run = Effect.fn("ApplyPatchTool.execute")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      if (!params.patchText) {
        return yield* Effect.fail(new Error("patchText is required"))
      }

      // Parse the patch to get hunks
      let hunks: Patch.Hunk[]
      try {
        const parseResult = Patch.parsePatch(params.patchText)
        hunks = parseResult.hunks
      } catch (error) {
        return yield* Effect.fail(new Error(`apply_patch verification failed: ${error}`))
      }

      if (hunks.length === 0) {
        const normalized = params.patchText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim()
        if (normalized === "*** Begin Patch\n*** End Patch") {
          return yield* Effect.fail(new Error("patch rejected: empty patch"))
        }
        return yield* Effect.fail(new Error("apply_patch verification failed: no hunks found"))
      }

      const instance = yield* InstanceState.context

      // Each section is worked out from what is on disk now, so a second section for the same file would replace the first.
      const named = (name: string) => FSUtil.resolve(path.resolve(instance.directory, name))
      const sections = hunks.map((hunk) => [
        ...new Set([hunk.path, ...(hunk.type === "update" && hunk.move_path ? [hunk.move_path] : [])].map(named)),
      ])
      const repeated = sections
        .flat()
        .find((name, index, all) => all.indexOf(name) !== index)
      if (repeated) {
        return yield* Effect.fail(
          new Error(
            `apply_patch verification failed: ${path.relative(instance.worktree, repeated)} is named by more than one section. Nothing was written. Put all changes to one file in one section, as several @@ chunks.`,
          ),
        )
      }

      // Validate file paths and check permissions
      const fileChanges: Array<{
        filePath: string
        oldContent: string
        newContent: string
        type: "add" | "update" | "delete" | "move"
        movePath?: string
        diff: string
        additions: number
        deletions: number
        bom: boolean
        /** What was at the destination when the patch was worked out: it may be overwritten, but only as it was then. */
        replaces?: string
      }> = []

      let totalDiff = ""

      // All the folders first, each once, and one answer for all of them and the edit. Prompt by prompt, a retry would use
      // up the first folder's answer on its way to the next one and never get to the end of a patch.
      const targets = hunks.flatMap((hunk) => [
        path.resolve(instance.directory, hunk.path),
        ...(hunk.type === "update" && hunk.move_path ? [path.resolve(instance.directory, hunk.move_path)] : []),
      ])
      // 1.2.8 row 40h (SK-e, C82): a skill folder is refused before any outside-folder prompt; nothing is asked or written
      // (Reach.editTrust checks again with the service's newest list).
      if (targets.some((file) => Reach.skillFolder(file, instance))) return yield* Effect.fail(new Reach.SkillFolderRefused())
      // 1.2.8 row 40f (AC-SEC11): the vault mirror folder likewise, before any prompt, mode on and off.
      if (targets.some((file) => Reach.vaultMirror(file, instance))) return yield* Effect.fail(new Reach.VaultMirrorRefused())
      // 1.3.0 row 147 (AC-S6-INBOX): the vault inbox likewise; notes go through swarm-web_vault_inbox.
      if (targets.some((file) => Reach.vaultInbox(file, instance))) return yield* Effect.fail(new Reach.VaultInboxRefused())
      // 1.3.7 row 65 (B9, SD-10): a mission folder's root and its 11_deliverables/ likewise. What a hunk writes is judged
      // in full; what it takes away (a delete, a move's source) only for 11_deliverables/, so a stray file can be moved out.
      const missionRoot = Reach.missionRootRefusal(
        hunks.flatMap((hunk) =>
          hunk.type === "delete" ? [] : [path.resolve(instance.directory, hunk.type === "update" && hunk.move_path ? hunk.move_path : hunk.path)],
        ),
        instance,
        hunks.flatMap((hunk) =>
          hunk.type === "delete" || (hunk.type === "update" && hunk.move_path) ? [path.resolve(instance.directory, hunk.path)] : [],
        ),
      )
      if (missionRoot) return yield* Effect.fail(missionRoot)
      const outside: Parameters<Tool.Context["ask"]>[0][] = []
      const scout: Tool.Context = { ...ctx, ask: (request) => Effect.sync(() => void outside.push(request)) }
      for (const target of targets) yield* assertExternalDirectoryEffect(scout, target)
      const folders = outside.filter(
        (request, index) => outside.findIndex((other) => other.patterns[0] === request.patterns[0]) === index,
      )
      const edited = targets.map((file) => path.relative(instance.worktree, file).replaceAll("\\", "/"))
      for (const request of folders) {
        const others = folders.filter((other) => other !== request)
        yield* ctx.ask({
          ...request,
          follows: [
            ...others.map((other) => ({ permission: other.permission, patterns: other.patterns })),
            { permission: "edit", patterns: edited },
          ],
        })
      }

      for (const hunk of hunks) {
        const filePath = path.resolve(instance.directory, hunk.path)

        switch (hunk.type) {
          case "add": {
            const oldContent = ""
            const newContent =
              hunk.contents.length === 0 || hunk.contents.endsWith("\n") ? hunk.contents : `${hunk.contents}\n`
            const split = Bom.split(newContent)
            const replaces = (yield* afs.existsSafe(filePath)) ? (yield* Bom.readFile(afs, filePath)).text : undefined
            // 1.3.5 row IN-1 (U20, spec 05 G1-G9): an add onto an existing file is judged against what is there.
            const next = { ...split, text: InitBlock.guard(replaces, split.text, path.relative(instance.worktree, filePath)) }
            const diff = trimDiff(createTwoFilesPatch(filePath, filePath, oldContent, next.text))

            let additions = 0
            let deletions = 0
            for (const change of diffLines(oldContent, next.text)) {
              if (change.added) additions += change.count || 0
              if (change.removed) deletions += change.count || 0
            }

            fileChanges.push({
              filePath,
              oldContent,
              newContent: next.text,
              type: "add",
              diff,
              additions,
              deletions,
              bom: next.bom,
              replaces,
            })

            totalDiff += diff + "\n"
            break
          }

          case "update": {
            // Check if file exists for update
            const stats = yield* afs.stat(filePath).pipe(Effect.catch(() => Effect.succeed(undefined)))
            if (!stats || stats.type === "Directory") {
              return yield* Effect.fail(
                new Error(`apply_patch verification failed: Failed to read file to update: ${filePath}`),
              )
            }

            const source = yield* Bom.readFile(afs, filePath)
            const oldContent = source.text
            let newContent = oldContent
            let bom = source.bom

            // Apply the update chunks to get new content
            try {
              const fileUpdate = Patch.deriveNewContentsFromChunks(
                filePath,
                hunk.chunks,
                Bom.join(source.text, source.bom),
              )
              newContent = fileUpdate.content
              bom = fileUpdate.bom
            } catch (error) {
              return yield* Effect.fail(new Error(`apply_patch verification failed: ${error}`))
            }

            const movePath = hunk.move_path ? path.resolve(instance.directory, hunk.move_path) : undefined
            const replaces =
              movePath && (yield* afs.existsSafe(movePath)) ? (yield* Bom.readFile(afs, movePath)).text : undefined
            // 1.3.5 row IN-1 (U20, spec 05 G1-G9): judged where the text lands (a move onto an existing file is judged
            // against that file), on the final text, and stamped before the prompt.
            newContent = InitBlock.guard(
              movePath ? replaces : oldContent,
              newContent,
              path.relative(instance.worktree, movePath ?? filePath),
            )

            const diff = trimDiff(createTwoFilesPatch(filePath, filePath, oldContent, newContent))

            let additions = 0
            let deletions = 0
            for (const change of diffLines(oldContent, newContent)) {
              if (change.added) additions += change.count || 0
              if (change.removed) deletions += change.count || 0
            }

            fileChanges.push({
              filePath,
              oldContent,
              newContent,
              type: hunk.move_path ? "move" : "update",
              movePath,
              diff,
              additions,
              deletions,
              bom,
              replaces,
            })

            totalDiff += diff + "\n"
            break
          }

          case "delete": {
            const source = yield* Bom.readFile(afs, filePath).pipe(
              Effect.catch((error) =>
                Effect.fail(
                  new Error(
                    `apply_patch verification failed: ${error instanceof Error ? error.message : String(error)}`,
                  ),
                ),
              ),
            )
            const contentToDelete = source.text
            const deleteDiff = trimDiff(createTwoFilesPatch(filePath, filePath, contentToDelete, ""))

            const deletions = contentToDelete.split("\n").length

            fileChanges.push({
              filePath,
              oldContent: contentToDelete,
              newContent: "",
              type: "delete",
              diff: deleteDiff,
              additions: 0,
              deletions,
              bom: source.bom,
            })

            totalDiff += deleteDiff + "\n"
            break
          }
        }
      }

      // Build per-file metadata for UI rendering (used for both permission and result)
      const files = fileChanges.map((change) => ({
        filePath: change.filePath,
        relativePath: path.relative(instance.worktree, change.movePath ?? change.filePath).replaceAll("\\", "/"),
        type: change.type,
        patch: change.diff,
        additions: change.additions,
        deletions: change.deletions,
        ...(change.movePath ? { movePath: change.movePath } : {}),
      }))

      for (const change of fileChanges) {
        if (change.type === "delete") continue
        Secrets.assertNoPlaceholder(
          change.newContent,
          change.oldContent,
          path.relative(instance.worktree, change.filePath),
        )
      }

      // Check permissions if needed. Where a move lands is what it changes, so it is judged and shown as well.
      const touched = fileChanges.flatMap((c) => (c.movePath ? [c.filePath, c.movePath] : [c.filePath]))
      const relativePaths = touched.map((file) => path.relative(instance.worktree, file).replaceAll("\\", "/"))
      const trust = yield* Reach.editTrust(ctx, instance, touched)
      yield* ctx.ask({
        permission: "edit",
        patterns: [...relativePaths, ...linkedLabels(instance.worktree, touched)],
        always: trust.risk ? [] : ["*"],
        metadata: {
          filepath: relativePaths.join(", "),
          diff: totalDiff,
          files,
          ...(trust.risk ? { risk: trust.risk } : {}),
        },
        harmless: trust.harmless,
        editClass: trust.editClass,
      })

      // In autonomous mode a deleted file is moved into the session's archive instead (U11 rule 4); only the person empties
      // it. A move hunk keeps its content at the new name, so it is not a deletion and stays as it was.
      const where = Option.isSome(autonomy)
        ? Option.isSome(sessions)
          ? yield* Autonomy.placeOf(sessions.value, ctx.sessionID).pipe(
              Effect.map((place) => ({ root: place.root.id, directory: place.directory })),
            )
          : { root: ctx.sessionID, directory: instance.directory }
        : undefined
      const archiving =
        where &&
        Option.isSome(autonomy) &&
        fileChanges.some((change) => change.type === "delete") &&
        (yield* autonomy.value.isOn(where))
          ? { where, record: autonomy.value.record }
          : undefined
      const archived: Archive.Moved[] = []
      const archiveIDs: string[] = []
      let saved: string | undefined

      // Apply the changes
      const updates: Array<{ file: string; event: "add" | "change" | "unlink" }> = []
      const label = (file: string) => path.relative(instance.worktree, file).replaceAll("\\", "/")
      const redo = (file: string) =>
        new Error(`apply_patch: ${label(file)} changed while this patch waited. Nothing was written. Read it again and redo the patch.`)
      const current = (file: string) =>
        Effect.gen(function* () {
          return (yield* afs.existsSafe(file)) ? (yield* Bom.readFile(afs, file)).text : undefined
        })

      // The patch was worked out before the prompt. Whatever landed since then has to survive this, and a patch applies
      // whole or not at all, so everything is checked before the first write.
      const apply = Effect.gen(function* () {
        const planned: Array<{ change: (typeof fileChanges)[number]; text: string }> = []
        for (const change of fileChanges) {
          const now = yield* current(change.filePath)
          if (change.type === "add") {
            if (now !== change.replaces) return yield* Effect.fail(redo(change.filePath))
            planned.push({ change, text: change.newContent })
            continue
          }
          if (now === undefined) return yield* Effect.fail(redo(change.filePath))
          if (change.type === "delete") {
            if (now !== change.oldContent) return yield* Effect.fail(redo(change.filePath))
            planned.push({ change, text: "" })
            continue
          }
          if (change.movePath && (yield* current(change.movePath)) !== change.replaces)
            return yield* Effect.fail(redo(change.movePath))
          const merged = now === change.oldContent ? change.newContent : FileSeen.merge(change.oldContent, change.newContent, now)
          if (merged === undefined) return yield* Effect.fail(redo(change.filePath))
          // A merge with what landed meanwhile keeps the /init block rules too (IN-1).
          const text =
            merged === change.newContent
              ? merged
              : InitBlock.guard(change.movePath ? change.replaces : now, merged, label(change.movePath ?? change.filePath))
          planned.push({ change, text })
        }

        // 1.2.6 FX-1 (gate M1 B1, C19g; U6, P-01b): as edit and write, an existing file no Undo covers is checkpointed
        // before it is overwritten or removed: an update, a move's source and an existing target, an add onto a file, and a
        // deletion the archive does not take. One checkpoint for the patch, before its first write; when it cannot be made
        // the patch stops with `checkpointFailedText` and nothing is written.
        saved = yield* checkpointBefore(
          ctx,
          instance,
          planned.flatMap(({ change }) =>
            change.type === "delete" && archiving ? [] : [change.filePath, ...(change.movePath ? [change.movePath] : [])],
          ),
          "apply_patch",
        )

        const written: string[] = []
        for (const { change, text } of planned) {
          const target = change.movePath ?? change.filePath
          yield* Effect.gen(function* () {
            if (change.type === "delete" && archiving) {
              const result = yield* Effect.promise(() =>
                Archive.move({
                  // The root's folder, as the shell and the person's archive route use: a subagent running in another
                  // folder still archives where the person looks and empties.
                  directory: archiving.where.directory,
                  paths: [change.filePath],
                  requestID: ctx.callID,
                  record: Autonomy.archiveRecorder(archiving.record, archiving.where),
                }),
              )
              if (!result.ok) return yield* Effect.fail(new Error(result.message))
              if (result.missing.length) return yield* Effect.fail(redo(change.filePath))
              // Same as the permission gate: a line that could not be written must not hold the agent up.
              if (!result.recorded)
                yield* Effect.logError("could not record an archived patch deletion", {
                  root: archiving.where.root,
                  archive: result.id,
                })
              archived.push(...result.moved)
              archiveIDs.push(result.id)
              updates.push({ file: change.filePath, event: "unlink" })
              written.push(change.filePath)
              return
            }
            if (change.type === "delete") {
              yield* afs.remove(change.filePath)
              updates.push({ file: change.filePath, event: "unlink" })
              written.push(change.filePath)
              return
            }
            yield* afs.writeWithDirs(target, Bom.join(text, change.bom))
            // Onto itself, or onto its own name in another case, the file just written is the one this would remove.
            if (change.type === "move" && FSUtil.resolve(target) !== FSUtil.resolve(change.filePath)) {
              yield* afs.remove(change.filePath)
              updates.push({ file: change.filePath, event: "unlink" })
              updates.push({ file: target, event: "add" })
            }
            if (change.type === "add") updates.push({ file: target, event: "add" })
            if (change.type === "update") updates.push({ file: target, event: "change" })
            written.push(target)
            // Inside the lock and after the formatter, so that what is remembered is what is on disk.
            // G10 (IN-1): a file holding the /init block is not formatted.
            const final =
              !InitBlock.holds(text) && (yield* format.file(target)) ? yield* Bom.syncFile(afs, target, change.bom) : text
            FileSeen.wrote(ctx.sessionID, target, final)
          }).pipe(
            Effect.mapError(
              (error) =>
                new Error(
                  `apply_patch: could not finish at ${label(target)}: ${error instanceof Error ? error.message : String(error)}. ${written.length ? `Already written: ${written.map(label).join(", ")}.` : "Nothing was written."} Read them before retrying.`,
                ),
            ),
          )
        }
      })
      // In one order everywhere, so that two patches over the same files cannot each hold what the other waits for.
      // Keyed the way `lock` keys them: a file and a link to it, or a rename that only changes case, are one lock.
      yield* [...new Set(touched.map((file) => FSUtil.resolve(file)))]
        .sort()
        .reduce<Effect.Effect<void, Error>>(
          (inner, file) => lock(file).withPermits(1)(inner),
          // 1.2.7 F-5: the re-check, checkpoint and writes wait for a revert of this folder, and a revert waits for them.
          apply.pipe(ActionCheckpoint.checkpointWriteHold(instance.directory)),
        )

      for (const change of fileChanges) {
        if (change.type === "delete") continue
        yield* events.publish(FileSystem.Event.Edited, { file: change.movePath ?? change.filePath })
      }

      // Publish file change events
      for (const update of updates) {
        yield* events.publish(Watcher.Event.Updated, update)
      }

      // Notify LSP of file changes and collect diagnostics
      for (const change of fileChanges) {
        if (change.type === "delete") continue
        const target = change.movePath ?? change.filePath
        yield* lsp.touchFile(target, "document")
      }
      const diagnostics = yield* lsp.diagnostics()

      // Generate output summary
      const summaryLines = fileChanges.map((change) => {
        if (change.type === "add") {
          return `A ${path.relative(instance.worktree, change.filePath).replaceAll("\\", "/")}`
        }
        if (change.type === "delete") {
          return `D ${path.relative(instance.worktree, change.filePath).replaceAll("\\", "/")}`
        }
        const target = change.movePath ?? change.filePath
        return `M ${path.relative(instance.worktree, target).replaceAll("\\", "/")}`
      })
      let output = `${saved ? `${saved}\n` : ""}Success. Updated the following files:\n${summaryLines.join("\n")}`
      if (archived.length) output += `\n\n${Archive.movedText(archived.length, archiveIDs.join(", "))}`

      for (const change of fileChanges) {
        if (change.type === "delete") continue
        const target = change.movePath ?? change.filePath
        const block = LSP.Diagnostic.report(target, diagnostics[FSUtil.normalizePath(target)] ?? [])
        if (!block) continue
        const rel = path.relative(instance.worktree, target).replaceAll("\\", "/")
        output += `\n\nLSP errors detected in ${rel}, please fix:\n${block}`
      }

      return {
        title: output,
        metadata: {
          diff: totalDiff,
          files,
          diagnostics,
        },
        output,
      }
    })

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context) =>
        run(params, ctx).pipe(Effect.orDie),
    }
  }),
)
