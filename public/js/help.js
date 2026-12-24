// Yardım ekranını ve oturum gerektiren ortak sayfa davranışlarını hazırlar.
import { paintIcons, requireSession } from "./common.js";

const user = await requireSession();
if (user) paintIcons();
