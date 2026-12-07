import express from "express";
import {
    Question as questionController,
    Option as optionController
} from "../../controller/index.js";
import { expressRoute, expressView, isAuthenticated, fsLogger, Mutate } from "../../../utils/index.js"
import { requireAdmin, requireMember } from "../../../utils/access.js";
// Reading is public. Creating, changing and deleting is for admins only.

const router = express.Router();
router
    .route('/')
    .get(expressRoute(
        async req => {
            // Read all entries
            let message = "";

            let optionStatus = await optionController.summary();
            let data = Mutate(await questionController.list()).map(elm => {
                return {
                    ...elm,
                    count: optionStatus[elm.name] ?? 0
                }
            })
            return { message, data };
        },
        questionController
    ))
    .post(
        isAuthenticated,
        expressRoute(
            async req => {
                optionController.request = req;
                let message = "";
                let data = Mutate(await questionController.list(
                    { ...req.body, category: req.user.category }
                ))

                return { message, data };
            },
            questionController
        ))
    .put(requireAdmin, expressRoute(
        async req => {
            // Create new entry
            let message = "";
            let data = await questionController.create(req.body);
            return { message, data };
        },
        questionController
    ))
// Everything one profile questionnaire needs in ONE call (the section packages' bridge.js): the questions named, their
// parent questions all the way up, and the options of each. It used to be one POST /question and one GET /option/:name
// per question, 8 to 220 calls for a single profile, which is why every profile took long to open on the live site.
//   POST /api/v1/question/bundle  { names: [...], skipOptions: [...] }  ->  data: [{ questions, options }]
// Questions are the member's panel's (same filter as POST /question); a name the panel has twice is left out, as there.
// The bank changes rarely, so an answer is kept for a minute per site, panel and list of names.
const BUNDLE_TTL = 60 * 1000;
const bundleCache = new Map();
router.post("/bundle", isAuthenticated, expressRoute(
    async req => {
        const list = (v) => [...new Set([].concat(v ?? []).map((x) => String(x ?? "").trim()).filter(Boolean))].slice(0, 3000);
        const want = list(req.body?.names);
        const skip = new Set(list(req.body?.skipOptions));
        const category = req.user.category;
        const key = JSON.stringify([req.origin, category, want, [...skip].sort()]);
        const hit = bundleCache.get(key);
        if (hit && hit.at > Date.now() - BUNDLE_TTL) return { message: "", data: hit.data };
        optionController.request = req;
        const questions = [];
        const seen = new Set();
        let queue = want;
        while (queue.length) {
            queue = [...new Set(queue)].filter((n) => n && !seen.has(n));
            if (!queue.length) break;
            queue.forEach((n) => seen.add(n));
            const found = Mutate(await questionController.list({ name: { $in: queue }, category }));
            const count = {};
            for (const q of found) count[q.name] = (count[q.name] || 0) + 1;
            const picked = found.filter((q) => count[q.name] === 1);
            questions.push(...picked);
            queue = picked.map((q) => q.parent).filter(Boolean);
        }
        const names = [...seen].filter((n) => !skip.has(n));
        const options = names.length ? Mutate(await optionController.list({ question: names })) : [];
        const data = [{ questions, options }];
        if (bundleCache.size > 500) bundleCache.clear();
        bundleCache.set(key, { at: Date.now(), data });
        return { message: "", data };
    },
    questionController
));
router.get("/all-questions", expressRoute(
    async req => {
        let optionModel = optionController.model;
        let questionModel = questionController.model;
        let data = await questionModel.aggregate([
            {
                $project: {
                    _id: 0,
                    name: "$name",
                    label: "$label",
                    parent:"$parent",
                    isPatient: {
                        $in: ["patient", "$category"]
                    },
                    isCareGiver: {
                        $in: ["care giver", "$category"]
                    },
                    isHealthcareProfessional: {
                        $in: ["healthcare professional", "$category"]
                    }
                }
            }
        ])
        return {
            message: "it works",
            data
        }
    },
    questionController
))
router
    .route('/:id')
    .get(expressRoute(
        async req => {
            // read single entry
            let message = "";
            let data = await questionController.read(req.params.id);
            return { message, data };
        },
        questionController
    ))
    .put(requireAdmin, expressRoute(
        async req => {
            // update single entry
            let message = "";
            let data = await questionController.update(req.params.id, req.body)
            return { message, data };
        },
        questionController
    ))
    .delete(requireAdmin, expressRoute(
        async req => {
            // delete single entry
            let message = "";
            let data = await questionController.delete(req.params.id)
            return { message, data };
        },
        questionController
    ))
export default router;