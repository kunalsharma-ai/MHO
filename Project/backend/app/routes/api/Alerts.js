// The member's portal messages from the MHO team (sent from MADP).
//   GET  /api/v1/alerts            the bell, Notifications and Messages pages
//   POST /api/v1/alerts/:id/read   mark one as read (MADP shows only the count)
import express from "express";
import { inbox, markRead } from "../../member/alerts.js";

const handle = (fn) => (req, res) =>
    Promise.resolve(fn(req))
        .then((data) => res.json({ status: "success", message: "", data }))
        .catch((e) => {
            console.error("alerts:", e.message);
            res.status(500).json({ status: "error", message: "Something went wrong. Please try again.", data: [] });
        });

export default express.Router()
    .get("/", handle((req) => inbox(req.user, req.origin)))
    .post("/:id/read", handle((req) => markRead(req.user, req.origin, req.params.id)));
