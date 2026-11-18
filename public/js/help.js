import { paintIcons, requireSession } from "./common.js";

const user = await requireSession();
if (user) paintIcons();
