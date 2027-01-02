import express from "express";
import * as partnerSurveys from "../../admin/partnerSurveys.js";
import { promptFor, record as recordPrompt } from "../../member/profilePrompt.js";
import { saveDevice } from "../../member/device.js";
import * as socialRewards from "../../member/socialRewards.js";
import { forMember as eventThemesFor, saveChoice as saveEventThemes } from "../../member/eventThemes.js";
import * as connect from "../../member/connect.js";
import { panelNewsFor } from "../../member/panelNews.js";
import { requireAdmin } from "../../../utils/access.js";
import {
    Survey as surveyController,
    User as userController,
    OTP as otpController,
    Answer as answerController,
    Response as responseController
} from "../../controller/index.js";
import {
    Mutate,
    expressRoute,
    expressView,
    isAuthenticated,
    fsLogger,
    getMailer,
    sendMail,
    Token,
    eventStream
} from "../../../utils/index.js"
import { REFUSAL_TEXT } from "../../lib/guardian.js";
import { pointsFor } from "../../lib/points.js";
import { getSettings as qualitySettings } from "../../utils/qualitySettings.js";
import { fillFromAccount } from "../../lib/accountAnswers.js";
import { nameAnswers, syncNameFromProfile, NameChangeError, NAME_KEY } from "../../lib/accountName.js";
import { socialAnswersError } from "../../lib/socialLinks.js";
import { joinProblem, takenBy, phoneKey } from "../../../utils/signupGuard.js";
Date.prototype.resetTime = function (type = "start") {
    if (type === "end") {
        this.setHours(23);
        this.setMinutes(59);
        this.setSeconds(59);
    } else {
        this.setHours(0);
        this.setMinutes(0);
        this.setSeconds(0);
    }
}
const special = {
    "address-practice": "stringify",
    "age": "skip",
    "respID": "skip"
}
const router = express.Router();
router
    .route('/')
    .get(expressRoute(
        async req => {
            if (!req.user || !req.user._id) throw new Error("Invalid request");
            answerController.request = req;
            let message = "";
            let data = Mutate(await userController.read(req.user._id))
            data.fullname = data.fullName;
            let navbar = [
                {
                    link: "/admin/dashboard",
                    text: "Admin Zone",
                    icon: "fa-solid fa-gear",
                    roles: ["admin", "superadmin", "root"]
                },
                {
                    link: "/member/dashboard",
                    text: "Dashboard",
                    icon: "icon-drawer",
                    roles: ["admin", "superadmin", "root", "respondent"]
                },
                {
                    link: "/member/myaccount",
                    text: "My Account",
                    icon: "icon-user",
                    roles: ["admin", "superadmin", "root", "respondent"]
                },
                {
                    link: "/member/settings",
                    text: "Settings",
                    icon: "icon-settings",
                    roles: ["admin", "superadmin", "root", "respondent"]
                }
            ]
                .map(link => link.roles.includes(data.role) ? ({
                    link: link.link,
                    text: link.text,
                    icon: link.icon
                }) : null)
                .filter(link => Boolean(link));
            data = { ...Mutate(data), ...req.user, navbar }
            return { message, data };
        },
        userController
    ))
    .post(expressRoute(
        async req => {
            if (!req.user || !req.user._id) throw new Error("Invalid request");
            answerController.request = req;
            let message = "";
            let data = Mutate(await userController.read(req.user._id))
            data.whatsapp = data.phone;
            const asked = Array.isArray(req.body?.questions) ? req.body.questions.map(String) : [];
            let temp = Mutate(await answerController.getAnswers({ user: req.user._id, question: { $in: asked } }))
            // the address given at sign-up, for questions the member has not answered in a profile yet (#44)
            // #113: the name question always shows the name on the account (My Account), with its parts
            const name = asked.includes(NAME_KEY) ? nameAnswers(data) : {};
            return { message, data: { ...data, ...fillFromAccount(data, asked, temp), ...temp, ...name } };
        },
        userController
    ))
    .patch(expressRoute(
        async req => {
            const [message, data] = ["Password Change Successfully", []];
            const { oldPassword, newPassword, cnfPassword } = req.body;
            if (newPassword !== cnfPassword) throw new Error("Invalid request")
            await userController.changePassword(oldPassword, newPassword);
            eventStream.emitEvent("user-changed-password", { user: req.user })
            return { message, data }
        },
        userController
    ))
    .put(expressRoute(
        async req => {
            const { terms } = req.body;
            const [message, data] = ["Updated successfully", []];
            // Only fields a member may change about themselves. Role, category, email, verification, account
            // status, DOB and origin can no longer be set through this route (they were before: mass assignment).
            const ALLOWED = ["name", "gender", "phone", "timezone", "address", "profilePicture", "notification", "socials", "terms", "consent", "postalCodeApplicable", "qualityScore"];
            const update = Object.fromEntries(Object.entries(req.body || {}).filter(([k]) => ALLOWED.includes(k)));
            // once MADP set this brand's quality settings the server credits profiles and surveys itself
            // (lib/qualityCredit.js), so the browser's number is ignored
            if ("qualityScore" in update && (await qualitySettings(req.origin)).stored) delete update.qualityScore;
            if ("qualityScore" in update) {
                // the member area credits +1 per completed item from the browser (hooks/useRewardsRefresh.js);
                // until that moves to the server, accept only small increases
                const current = Number(req.user.qualityScore) || 0;
                const wanted = Number(update.qualityScore);
                if (!Number.isFinite(wanted) || wanted < current || wanted > Math.min(200, current + 5)) delete update.qualityScore;
            }
            if (update.name && typeof update.name === "object") update.name = { salutation: update.name.salutation, first: update.name.first, middle: update.name.middle, last: update.name.last };
            await userController.update(req.user._id, update);
            if (!!terms) {
                eventStream.emitEvent("user-accepted-terms", { ...req.user, terms })
            } else {
                eventStream.emitEvent("user-updated", { ...req.user, ...req.body })
            }
            return { message, data };
        },
        userController
    ))
router
    // points: synced from everything the member earned, then read from the Reward ledger (lib/points.js)
    .get("/points", expressRoute(
        async req => ({ message: "", data: await pointsFor(req.user) }),
        userController
    ))
    // called by the member area right after a profile, survey or referral finished, so the credit shows at once
    .post("/points/sync", expressRoute(
        async req => {
            const data = await pointsFor(req.user, { fresh: true });
            return { message: data.added ? `${data.added} new reward${data.added === 1 ? "" : "s"} credited` : "", data };
        },
        userController
    ))
    .get(`/statistics`, expressRoute(
        async req => {
            let data = [];
            let message = "";

            responseController.request = req;
            data = Mutate(await responseController.surveySummary());
            if (data.length === 1) data = data[0]
            return { message, data }
        },
        responseController
    ))
    .get(`/rewards`, expressRoute(
        async req => {
            const p = await pointsFor(req.user);
            return { message: "", data: { total: p.totalPoints, claimed: p.redeemPoints, earned: p.totalPoints + p.redeemPoints, pending: p.pendingPoints } };
        },
        responseController
    ))
    .patch(`/answer`, expressRoute(
        async req => {
            let [message, data] = ["Updated successfully", []]
            // social accounts: WhatsApp a number only, the others a profile link only (lib/socialLinks.js)
            const socialProblem = socialAnswersError(req.body);
            if (socialProblem) throw new Error(socialProblem);
            // #113: a name answered here is the account name (lib/accountName.js)
            await syncNameFromProfile(req.user._id, req.body);
            const questions = Object.keys(req.body);
            const answers = questions.map(fld => {
                return {
                    user: req.user._id,
                    question: fld,
                    answer: req.body[fld]
                }
            })
            const result = await answerController.save(answers)
            if (result.refused.length && !result.saved.length) throw new Error(REFUSAL_TEXT[result.refused[0].reason] || "This answer cannot be changed.")
            return { message, data: result }
        },
        answerController
    ))
    // members can't change their own segment: admins only
    .patch("/change-category", requireAdmin, expressRoute(
        async req => {
            const [message, data] = [
                "Category Updated",
                await userController.changeCategory(req.body.category)
            ];
            return { message, data };
        },
        userController
    ))
    .patch("/payment-method", expressRoute(
        async req => {
            const [message, data] = [
                "Payment Method Updated",
                await userController.changePaymentMethod(req.body)
            ];
            eventStream.emitEvent("user-changed-payment-method", {
                ...req.user, info: {
                    ...req.body
                }
            })
            return { message, data };
        },
        userController
    ))
    .patch("/parent-details",
        expressRoute(
            async req => {
                await userController.update(req.user._id, { ...req.body });
                let user = Mutate(await userController.read(req.user._id))
                return {
                    status: "success",
                    message: "",
                    data: user
                }
            },
            userController
        )
    )
router
    .route("/change-email")
    .patch(expressRoute(
        async req => {
            let [message, data] = ["", await userController.read(req.user._id)];
            // say straight away when the new address can't be used (taken in any brand, or a temporary inbox)
            const { User: UserModel } = await import("../../model/index.js");
            const problem = await joinProblem(UserModel.collection, { mail: req.body?.email, exceptId: String(req.user._id) });
            if (problem) throw new Error(problem.code === "email_in_use" ? "This e-mail address is already used by another account." : problem.message);
            let otp = await otpController.generate(
                data._id,
                "email",
                req.origin,
                1 * 24 * 60 * 60 * 1000
            );
            let token = Token.generate({
                user: data._id,
                otp: otp.code,
                email: req.body.email
            }, "24h")
            let mailer = await getMailer(
                "register",
                "change-email",
                {
                    user: data,
                    token,
                    email: req.body.email
                }
            )

            await sendMail(
                { origin: req.origin, "content-type": "application/json" },
                data.mail,
                "My Health Opinions: Update E-Mail Address",
                mailer.data
            )
            message = `Please check your inbox and spam folders of email (${data.mail}) to proceed further in the process.`
            return { message, data };
        },
        userController
    ))
router
    .route("/invite")
    .post(expressRoute(
        async req => {
            const me = await userController.read(req?.user?._id);
            let mails = req.body.emails ?? [];
            let users = Mutate(await userController.list({
                mail: { $in: mails }
            })).map(u => u.mail)
            const emails = mails.filter(e => !users.includes(e));
            // /*
            let mailer = await getMailer(
                "register",
                "invite",
                {
                    user: me,
                    ref: {
                        link: `https://${req.origin}/?ref=${me._id}&signup`
                    }
                }
            )

            for (let index = 0; index < emails.length; index++) {
                const email = emails[index];
                await sendMail(
                    {
                        origin: req.origin,
                        "content-type": "application/json"
                    },
                    email,
                    `Invitation from ${me.fullName} to join My Health Opinions, A survey portal for Healthcare Industry`,
                    mailer.data
                )
            }
            await userController.addInvites(emails);
            eventStream.emitEvent("user-invited-friends", {
                invited: emails,
                alreadyRegistered: users
            })
            return {
                message: "E-Mail Sent Successfully", data: {
                    invited: emails,
                    alreadyRegistered: users
                }
            }
        },
        userController
    ))
    .get(expressRoute(
        async req => {
            return {
                message: "",
                data: await userController.invitedUsers()
            }
        },
        userController
    ))
router
    .route("/profile")
    // the member's own profile answers. Teen members: see lib/guardian.js for who may change which answer.
    .patch(async (req, res) => {
        try {
            const user = req.user;
            if (!user || Object.keys(req.body || {}).length < 1) return res.status(400).json({ status: "error", message: "Invalid request" });
            // #113: the name answered in the Basic profile is the account name, changed under My Account's rule
            try {
                await syncNameFromProfile(user._id, req.body);
            } catch (e) {
                if (e instanceof NameChangeError) return res.status(e.status).json({ status: "error", code: "NAME_LOCKED", message: e.message, data: [] });
                throw e;
            }
            const questions = Object.keys(req.body || {});
            answerController.request = req;
            const result = await answerController.save(questions.map((fld) => ({ user: user._id, question: fld, answer: req.body[fld] })));
            if (result.refused.length && !result.saved.length) {
                return res.status(403).json({ status: "error", code: "ANSWER_REFUSED", message: REFUSAL_TEXT[result.refused[0].reason] || "This answer cannot be changed.", data: result });
            }
            res.json({ status: "success", message: "Profile updated successfully", data: result });
        } catch (error) {
            fsLogger.Log(`me/profile failed: ${error.message}`);
            res.status(500).json({ status: "error", message: "Your answer was not saved. Please try again." });
        }
    })
router
    .route("/survey")
    .get(expressRoute(
        async req => {
            let message = "";
            let data = await responseController.mySurveyCounts();
            return { message, data }
        },
        responseController
    ))
    .post(expressRoute(
        async req => {
            let message = "";
            const { dateRange, source, status } = req.body;
            let filters = {}
            if (dateRange && (dateRange instanceof Array) && dateRange.length === 2) {
                const start = new Date(dateRange[0]);
                const end = new Date(dateRange[1]);
                start.resetTime("start");
                end.resetTime("end");
                filters = {
                    ...filters,
                    createdAt: {
                        $gte: start,
                        $lte: end
                    }
                }
            }
            if (source) {
                filters = {
                    ...filters,
                    source
                }
            }
            if (status) {
                filters = {
                    ...filters,
                    status
                }
            }
            let data = await responseController.mySurveys(filters);
            // throw new Error("Under development")
            return { message, data }
        },
        responseController
    ))
    .put(expressRoute(
        async req => {
            let message = "";
            // a partner survey sent by MADP (its own personal link per member, no Survey record)
            if (partnerSurveys.isPartnerSlug(req.body?.slug))
                return { message, data: { ...(await partnerSurveys.start(req.origin, req.user._id, req.body.slug)), userInfo: req.user } };
            surveyController.request = req;
            let data = await surveyController.openBySlug(req.body.slug)
            if (!data) throw new Error("Invalid Request");
            let resp = Mutate(await responseController.createOrUpdate({
                user: req.user._id,
                survey: {
                    name: data.name,
                    slug: data.slug
                },
                timeline: {
                    start: new Date(),
                },
                telemetry: [
                    {
                        key: "UserAgent",
                        value: req.headers["user-agent"]
                    },
                    {
                        key: "Languages",
                        value: req.headers["accept-language"]
                    },
                    {
                        key: "IP Address",
                        value: req.clientIP
                    }
                ],
                status: "dropout",
                source: data.source,
                points: data.points
            }))

            eventStream.emitEvent("survey-internal-started", {
                user: req.user,
                response: resp
            })
            return { message, data: { ...data, respID: resp._id, userInfo: req.user } }
        },
        responseController
    ))
    .patch(expressRoute(
        async req => {
            surveyController.request = req;
            answerController.request = req;
            let message = "";
            let data = []
            let response = await responseController.read(req.body.respID);

            if (response.status !== "dropout") throw new Error("Invalid request");

            const answers = Object.entries(req.body).map(([fld, value]) => {
                let answer = value;
                switch (special[fld]) { //special fields
                    case "stringify":
                        answer = JSON.stringify(value);
                        break;
                    case "skip":
                        return null;
                    default:
                        break;
                }
                return {
                    user: req.user._id,
                    question: fld,
                    answer
                }
            }).filter(val => Boolean(val))
            // console.log(answers);
            const questions = Object.keys(answers);
            // throw new Error("On Hold");
            const me = questions.filter(fld => typeof req.body[fld] === "object" && !Array.isArray(req.body[fld])).map(
                fld => {
                    let temp = fld.split("-")
                    const ans = req.body[fld];
                    let gps = ans?.consent === "Yes" ? {
                        type: "Point",
                        coordinates: [ans.coordinates.lat, ans.coordinates.lng]
                    } : null;

                    if (temp[0] === "address") {
                        return {
                            address: {
                                tag: temp[1],
                                house: ans.line1,
                                street: ans.line2,
                                city: ans.city,
                                state: ans.state,
                                zipcode: ans.zipcode,
                                country: ans.country,
                                gps
                            }
                        }
                    }
                    else {
                        return { [fld]: ans }
                    }
                }
            )
            userController.req = req;
            for (let index = 0; index < me.length; index++) {
                const element = me[index];
                let resp = await userController.update(req.user._id, element)
            }
            eventStream.emitEvent("survey-internal-completed", {
                user:req.user,
                response
            })
            await answerController.save(answers)
            response.status = "complete";
            response.timeline.end = new Date();
            await response.save()
            return { message, data }
        },
        responseController
    ))

// The member changes their own name or mobile number on My Account. Each can be changed ONCE (Kunal, 2026-12-07);
// after that the screen says so and a support ticket is the way. The sign-in email, date of birth and gender stay locked.
//   PATCH /api/v1/me/details  { name: { first, middle, last } }  or  { phone: "+91 98991 23321" }   (middle: #104)
// Answers { status, message, data: [{ name, phone, selfEdits }] }.
const NAME_PART = /^[\p{L}\p{M}][\p{L}\p{M} .'-]{0,49}$/u;
router.patch("/details", async (req, res) => {
    const fail = (code, message) => res.status(code).json({ status: "error", message, data: [] });
    try {
        const { User } = await import("../../model/index.js");
        const { parsePhoneNumberFromString } = await import("libphonenumber-js");
        const me = await User.findById(req.user._id).select("name phone selfEdits category").lean();
        if (!me) return fail(404, "Account not found.");
        const b = req.body || {};
        const set = {};
        const edits = me.selfEdits || {};
        if (b.name !== undefined) {
            if (edits.name) return fail(409, "You have already changed your name once. To change it again, please open a support ticket.");
            const first = String(b.name?.first ?? "").replace(/\s+/g, " ").trim();
            const last = String(b.name?.last ?? "").replace(/\s+/g, " ").trim();
            // a request without a middle name keeps the one on the account
            const middle = b.name?.middle === undefined ? me.name?.middle || "" : String(b.name.middle ?? "").replace(/\s+/g, " ").trim();
            if (!NAME_PART.test(first)) return fail(422, "Please enter your first name using letters only.");
            if (middle && !NAME_PART.test(middle)) return fail(422, "Please enter your middle name using letters only.");
            if (last && !NAME_PART.test(last)) return fail(422, "Please enter your last name using letters only.");
            if (first === (me.name?.first || "") && middle === (me.name?.middle || "") && last === (me.name?.last || "")) return fail(422, "That is already your name.");
            set["name.first"] = first;
            set["name.middle"] = middle;
            set["name.last"] = last;
            set["selfEdits.name"] = new Date();
        }
        if (b.phone !== undefined) {
            if (edits.phone) return fail(409, "You have already changed your mobile number once. To change it again, please open a support ticket.");
            const raw = String(b.phone ?? "").trim();
            if (!/^\+?[\d\s()-]{6,20}$/.test(raw)) return fail(422, "Please enter your mobile number with the country code, digits only, for example +91 98765 43210.");
            const p = parsePhoneNumberFromString(raw.startsWith("+") ? raw : `+${raw}`);
            if (!p || !p.isValid()) return fail(422, "This mobile number is not valid. Please check the country code and the number.");
            const e164 = p.format("E.164");
            if (e164.replace(/^\+/, "") === String(me.phone || "").replace(/^\+/, "")) return fail(422, "That is already your mobile number.");
            // one person, one account: not a number another account holds, in this brand or another, however it was
            // saved (a Teen's optional phone is often a parent's, so it is not compared)
            if (!/minor|teen/i.test(String(me.category || "")) && (await takenBy(User.collection, { phone: e164, exceptId: me._id })).phone)
                return fail(409, "This mobile number is already registered with another account. Your one-time change has not been used.");
            set.phone = e164;
            set.phoneKey = phoneKey(e164);
            set["isVerified.phone"] = "unverified";
            set["selfEdits.phone"] = new Date();
        }
        if (!Object.keys(set).length) return fail(422, "Nothing to change.");
        set.updatedAt = new Date();
        // straight to the collection: the schema's phone setter and validator expect another format
        await User.collection.updateOne({ _id: me._id }, { $set: set });
        const after = await User.findById(me._id).select("name phone selfEdits").lean();
        // #113: the Basic profile's name answer follows the account name
        if (b.name !== undefined) {
            try {
                answerController.request = req;
                await answerController.save([{ user: req.user._id, question: NAME_KEY, answer: nameAnswers(after)[NAME_KEY] || "" }]);
            } catch (e) { console.error("me/details name answer:", e.message); }
        }
        eventStream.emitEvent("user-updated", { ...req.user, name: after.name, phone: after.phone });
        const what = b.name !== undefined && b.phone !== undefined ? "Your name and mobile number were" : b.name !== undefined ? "Your name was" : "Your mobile number was";
        return res.json({ status: "success", message: `${what} changed. This change can be made only once.`, data: [{ name: after.name, phone: after.phone, selfEdits: after.selfEdits }] });
    } catch (e) {
        console.error("me/details:", e.message);
        return fail(500, "It could not be saved. Please try again.");
    }
});

// Phone, tablet or computer, and its system (member/device.js)
router.put("/device", expressRoute(async (req) => ({ message: "", data: await saveDevice(req) }), userController));

// The "please finish your profile" pop-up (member/profilePrompt.js): what to show now, and what the member did with it
router
    .route("/profile-prompt")
    .get(expressRoute(async (req) => ({ message: "", data: await promptFor(req) }), userController))
    .post(expressRoute(async (req) => ({ message: "", data: await recordPrompt(req, String(req.body?.event || "")) }), userController));

// Social Media Rewards (member/socialRewards.js): the section, a submission (multipart when it has a screenshot), and
// the launch pop-up
router
    .route("/social-rewards")
    .get(socialRewards.memberRoute((req) => socialRewards.sectionFor(req)))
    .post(socialRewards.memberRoute((req) => socialRewards.submit(req)));
router
    .route("/social-rewards/popup")
    .get(socialRewards.memberRoute((req) => socialRewards.popupFor(req)))
    .post(socialRewards.memberRoute((req) => socialRewards.record(req, String(req.body?.event || ""))));
// Special-event themes (member/eventThemes.js): the coming days for this member, and which ones they want to see
router
    .route("/event-themes")
    .get(expressRoute(async (req) => ({ message: "", data: await eventThemesFor(req) }), userController))
    .put(expressRoute(async (req) => ({ message: "", data: await saveEventThemes(req, req.body || {}) }), userController));

// Connect (member/connect.js): whether the menu shows it, the member's answers, and the one-use address to open it
router
    .route("/connect")
    .get(connect.memberRoute((req) => connect.stateFor(req)))
    .post(connect.memberRoute((req) => connect.act(req)));
// and what waits there, for the bell of the dashboard: numbers only
router.route("/connect/news").get(connect.memberRoute((req) => connect.newsFor(req)));
// new surveys and profiles of this panel: how many and since when, never which (member/panelNews.js)
router.route("/connect/panel").get(connect.memberRoute((req) => panelNewsFor(req)));
router.route("/connect/terms").get(connect.memberRoute((req) => connect.termsFor(req)));
router.route("/connect/push").post(connect.memberRoute((req) => connect.pushFor(req)));

export default router;