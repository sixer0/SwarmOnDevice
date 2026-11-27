interface ImportMetaEnv {
  readonly OPENCODE_CHANNEL: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module "virtual:opencode-server" {
  export namespace Server {
    export const listen: typeof import("../../../opencode/dist/types/src/node").Server.listen
    export type Listener = import("../../../opencode/dist/types/src/node").Server.Listener
  }
  // Row 38b (SEC-06): the per-launch desktop nonce, set by the sidecar before Server.listen.
  export namespace DesktopNonce {
    export const set: typeof import("../../../opencode/dist/types/src/node").DesktopNonce.set
  }
  // 1.3.8 row 89 (R-16): the per-launch caller key, set by the sidecar before Server.listen (opencode
  // server/caller-key.ts). Declared here, not taken from the built types, so a stale dist cannot hide it.
  export namespace CallerKey {
    export const set: (key: string | undefined) => void
  }
  export namespace RunLease {
    export const host: typeof import("../../../opencode/dist/types/src/node").RunLease.host
    // 1.3.4 (T-12): restart with hand-over. Declared here, not taken from the built types, so a stale dist cannot hide it.
    export const handOver: () => number
  }
  // 1.3.4 (T-12, owner U4): the consent a person-started restart carries once (opencode permission/consent-carry.ts).
  export namespace ConsentCarry {
    export const write: () => number
  }
  export namespace Config {
    export const get: typeof import("../../../opencode/dist/types/src/node").Config.get
    export type Info = import("../../../opencode/dist/types/src/node").Config.Info
  }
  export const bootstrap: typeof import("../../../opencode/dist/types/src/node").bootstrap
}
