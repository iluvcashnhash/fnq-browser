/** Goes to the tab that shows this film, song or folder of photos already, or opens one. */
import { send } from "../ui.js";

export const openMedia = (id, { at = null, name = null } = {}) => send({ action: "media", id, at, name });
