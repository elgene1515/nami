// Which parts of Home's "Where your money is" each signed-in user switched
// off (2026-12-26). In memory only, like the day folds: a reload or a new tab
// shows every part again, so a hidden part is never forgotten about.
import { HiddenParts } from '@nami/shared';

export const hiddenParts = new HiddenParts();
