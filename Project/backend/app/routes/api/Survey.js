import express from "express";
import { Response as responseController, Survey as surveyController } from "../../controller/index.js";
import { Mutate, expressRoute, expressView, isAuthenticated, fsLogger } from "../../../utils/index.js"
import { requireAdmin, requireMember } from "../../../utils/access.js";
// Reading surveys is public. Creating, changing and deleting them, and the response lists, are for admins only.

// how a member's own response can end when they come back from a partner's survey
const MEMBER_END_STATUSES = ["complete", "terminate", "overquota"];
const isId = (v) => /^[a-f0-9]{24}$/i.test(v);

const router = express.Router();
router
    .route('/')
    .get(expressRoute(
        async req => {
            // Read all entries
            let message = "";
            let data = await surveyController.list()
            return { message, data };
        },
        surveyController
    ))
    .post(isAuthenticated, expressRoute(
        async req => {
            let message = "";
            let data = Mutate(await surveyController.list(req.body))
            return { message, data }
        },
        surveyController
    ))
    .put(requireAdmin, expressRoute(
        async req => {
            // Create new entry
            let message = "Survey created";
            let data = await surveyController.create(req.body);
            return { message, data };
        },
        surveyController
    ))
router
    .route("/responses/:slug")
    .get(requireAdmin, expressRoute(
        async req => {
            let data = await responseController.list({
                "survey.slug":req.params.slug
            })
            return { message: "", data }
        },
        responseController
    ))
router.post(
    "/responses",
    requireAdmin,
    expressRoute(
        async req => {
            let data = await responseController.listResponses({
                ...req.body
            })
            return { message: "", data }
        },
        responseController
    )
)
/** The response named by sid, when it is the signed-in member's own (or the caller is an admin). */
async function ownResponse(req) {
    const sid = String(req.body?.sid ?? "");
    if (!isId(sid)) throw new Error("Invalid request");
    const data = await responseController.read(sid);
    if (!data) throw new Error("Invalid request");
    if (!req.isAdmin && String(data.user?._id ?? data.user) !== String(req.user._id)) throw new Error("Invalid request");
    return data;
}
// The status page (/survey/status?sid=...&status=...) calls these two. They did not exist, so how a partner's survey
// ended was never saved. A response ends once, from invited or dropout. The points keep waiting for an admin's approval.
router
    .route("/response")
    .patch(requireMember, expressRoute(
        async req => {
            const status = String(req.body?.status ?? "").toLowerCase();
            let data = await ownResponse(req);
            if (MEMBER_END_STATUSES.includes(status) && ["invited", "dropout", ""].includes(String(data.status || ""))) {
                await responseController.update(String(data._id), { status, "timeline.end": new Date() });
                data = await responseController.read(String(data._id));
            }
            return { message: "", data }
        },
        responseController
    ))
    // 1 to 5 stars, only after the survey ended. A second rating replaces the first.
    .put(requireMember, expressRoute(
        async req => {
            const rating = Number(req.body?.rating);
            if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error("Invalid request");
            const data = await ownResponse(req);
            if (!MEMBER_END_STATUSES.includes(String(data.status || ""))) throw new Error("You can rate a survey once it has ended");
            await responseController.update(String(data._id), { rating, ratedAt: new Date() });
            return { message: "Thanks for your rating", data: { sid: String(data._id), rating } }
        },
        responseController
    ))
router
    .route('/:id')
    .get(expressRoute(
        async req => {
            // read single entry
            let message = "";
            let data = await surveyController.read(req.params.id);
            return { message, data };
        },
        surveyController
    ))
    .put(requireAdmin, expressRoute(
        async req => {
            // update single entry
            let message = "Survey updated";
            let data = await surveyController.update(req.params.id, req.body)
            return { message, data };
        },
        surveyController
    ))
    .delete(requireAdmin, expressRoute(
        async req => {
            // delete single entry
            let message = "Survey Deleted";
            let data = await surveyController.delete(req.params.id)
            return { message, data };
        },
        surveyController
    ))
export default router;