import fs from "fs";
import os from "os";
import path from "path";

// Where screenshots go. The API runs as the "node" user in /app (backend Dockerfile), so the old fixed folder
// /src/public/social/screenshots (docker-compose mounts ./uploads there, which the server creates owned by root) could
// not be written: every "Verify" ended in "Something went wrong" (issue #114). The first folder that can be written is
// used, and screenshots are read back from any of them. Keep MHO_SOCIAL_SHOTS (or the mounted folder) writable by
// uid 1000 so screenshots survive a redeploy; the fallbacks inside the container do not.
const SHOT_DIRS = [...new Set([
    process.env.MHO_SOCIAL_SHOTS,
    "/src/public/social/screenshots",
    path.join(process.cwd(), "uploads", "social"),
    path.join(os.tmpdir(), "mho-social-screenshots"),
].filter(Boolean))];
export async function storeShot(name, shot) {
    let last;
    for (const dir of SHOT_DIRS) {
        try {
            fs.mkdirSync(dir, { recursive: true });
            const file = path.join(dir, name);
            if (typeof shot.mv === "function") await shot.mv(file);
            else fs.writeFileSync(file, shot.data);
            return file;
        } catch (e) {
            last = e;
        }
    }
    throw last || new Error("no folder for screenshots");
}
export const findShot = (name) => SHOT_DIRS.map((d) => path.join(d, path.basename(name))).find((f) => fs.existsSync(f)) || "";
