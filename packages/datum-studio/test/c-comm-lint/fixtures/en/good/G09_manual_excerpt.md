<!-- expect: | mode=doc lang=EN -->
## 9 · Sentences

A writer keeps each sentence to one main claim and one support element, because a reader who must hold two claims at once reads the sentence twice. The limits below come from the reader classes of Chapter 2, and the checker tests each of them.

**S-04 · MUST · Tier 1 · all classes.** Write no semicolons in prose, and use a full stop between two claims instead.

Why: a semicolon joins two claims that a second-language reader must then separate again.

Right: "Rekadaya builds the platform. The agency owns the data." Wrong: "Rekadaya builds the platform; the agency owns the data."

Check: the checker reports each semicolon in prose under S-04.

<!-- lint off -->
Before (31 words): "It is worth noting that the robust, seamless platform is the heart of the market; frankly, it is pivotal."
<!-- lint on -->

```
CONTROL BLOCK
Tier:                 SERAH
```
