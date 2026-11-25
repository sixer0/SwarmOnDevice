/**
 * Swarm 1.3.8 row 54a (F11, K-27): the `timeline` decoration module. Contract stub that draws nothing; row 70b fills
 * it (axis, markers, bars). Its routes go through `timelineRoute` (decor/timeline-route.ts).
 */
import type { FamilyDecor } from "../family-decor";
import { timelineRoute } from "./timeline-route";

export const timelineDecor: FamilyDecor = { route: timelineRoute };
