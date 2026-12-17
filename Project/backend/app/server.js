import express from "express";
import cors from "cors";
import fileUpload from "express-fileupload";
import compression from "compression";
import { realIp } from "../utils/clientIp.js";
import mongoose from "mongoose";
import { warmQualitySettings } from "../utils/qualitySettings.js";
import { fillIdentityKeys } from "../utils/signupGuard.js";
import "./events/index.js";
import {
    default as routes
} from "./routes/index.js";
import {
    setOrigin,
    expressRoute,
    fsLogger,
    eventStream
} from "../utils/index.js";
const jsonBody = express.json();

(async () => {
    const env = {
        port: process.env.port ?? 3000,
        db: process.env.mongodb ?? "mongodb://mongo/mho"
    }
    await mongoose.connect(env.db);
    // starting quality score of every brand that MADP set, so new members start there (utils/qualitySettings.js)
    await warmQualitySettings().catch((e) => console.error("quality settings not loaded", e));
    // one person, one account: give older accounts their e-mail and mobile keys in the background (writes only those
    // two fields; SIGNUP_KEYS_BACKFILL=off skips it). Sign-ups work meanwhile, matching older accounts as typed.
    if (process.env.SIGNUP_KEYS_BACKFILL !== "off")
        fillIdentityKeys(mongoose.model("User").collection).catch((e) => console.error("one-account keys not filled", e?.message));
    const app = express();
    app
        .disable("x-powered-by")
        .set("view-engine", "twig")
        .set('views', "app/views")
        .use([
            // gzip every answer: the gateway sends API answers as they are, and the profile questionnaires read large
            // option lists (the job titles alone are 2.8 MB of JSON, about 10x smaller gzipped)
            compression({ threshold: 1024 }),
            express.static("/src/public"),
            cors({
                origin: [
                    "https://www.myhealthopinions.com",
                    "https://madp.sampledge.com",
                    "https://supply360.sampledge.com",
                    "https://mho.sampledge.duckdns.org", 
                    "https://admin.sampledge.duckdns.org"
                ],
                credentials: true,
                allowedHeaders: ["Content-Type", "Authorization", "test"],
                methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]
            }),
            // The MADP admin API (/api/v1/admin) reads its own JSON with a larger limit: question bank files are several MB.
            // The member help desk (/api/v1/helpdesk) also reads its own JSON: a ticket may carry a 2 MB screenshot.
            (req, res, next) => (req.path.startsWith("/api/v1/admin/") || req.path.startsWith("/api/v1/helpdesk/") ? next() : jsonBody(req, res, next)),
            express.urlencoded({
                extended: true
            }),
            realIp,
            fileUpload(),
            setOrigin,
            routes
        ])
        // Unknown route: a real 404 with the usual error answer (it used to answer 200, which MADP and the site read as
        // success).
        .use((req, res) => {
            eventStream.emitEvent("server-fallback", {
                headers: req.headers,
                message: "Fallback route called"
            })
            return res.status(404).json({ status: "error", message: "Not found", data: [] })
        })
        .listen(env.port, () => {
            eventStream.emitEvent("server-started", { port: env.port });
        })
})();

