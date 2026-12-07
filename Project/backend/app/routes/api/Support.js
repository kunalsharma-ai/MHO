import express from "express";
import {
    Support as supportController,
    User
} from "../../controller/index.js";
import {
    Mutate,
    expressRoute,
    expressView,
    isAuthenticated,
    fsLogger,
    getMailer,
    sendMail,
    Token
} from "../../../utils/index.js"
import { User as UserModel } from "../../model/index.js";
import { ADMIN_ROLES } from "../../../utils/access.js";
const router = express.Router();

// Who may see which tickets (#101). Support staff (admin roles and agents) see every ticket of the site, as before.
// A member sees, opens and replies to their own tickets only (raised with their sign-in email); before, any signed-in
// member could list or open everyone's tickets. Answers for someone else's ticket look like a missing ticket.
const STAFF = [...ADMIN_ROLES, "agent"];
router.use(async (req, res, next) => {
    try {
        if (req.appClient) { req.supportScope = null; return next(); }
        const me = await UserModel.findById(req.user?._id).select("+role mail").lean();
        if (!me) return res.status(401).json({ status: "error", message: "Please log in again.", data: [] });
        req.supportScope = STAFF.includes(String(me.role || "").toLowerCase()) ? null : String(me.mail || "").toLowerCase();
        return next();
    } catch (e) {
        return res.status(500).json({ status: "error", message: "Something went wrong. Please try again.", data: [] });
    }
});
const mine = (req, ticket) => !req.supportScope || String(ticket?.issueRaisedBy?.email || "").toLowerCase() === req.supportScope;
async function ownTicket(req) {
    const ticket = await supportController.read(req.params.id);
    if (!ticket || !mine(req, ticket)) throw new Error("Ticket not found.");
    return ticket;
}

router
    .route("/")
    .get(expressRoute(
        async req => {
            // showing all requests
            let message = ""
            let data = await supportController.list(req.supportScope ? { "issueRaisedBy.email": req.supportScope } : {}, null, {
                _id: -1
            });
            return { message, data };
        },
        supportController
    ))
    .post(expressRoute(
        async req => {
            // showing all requests
            let message = ""
            const filter = { ...req.body };
            if (req.supportScope) filter["issueRaisedBy.email"] = req.supportScope;
            let data = await supportController.list(filter, null, {
                _id: -1
            });
            return { message, data };
        },
        supportController
    ))
    .put(expressRoute(
        async req => {
            User.request = req;
            const {
                subject = "",
                description = "",
                category = "",
                department = "",
                attachments = [],
                tags = "",
                priority = ""
            } = req.body;
            let issueRaisedBy;
            if ("user" in req.body && !req.supportScope) {
                const temp = await User.list({
                    mail: req.body.user
                })
                if (temp.length === 1) issueRaisedBy = {
                    name: temp[0].fullName,
                    email: temp[0].mail
                };
                else throw new Error("Something went wrong, Please contact administrator");
            } else {
                const temp = await User.read(req.user._id)
                issueRaisedBy = {
                    name: temp.fullName,
                    email: temp.mail
                }
            }
            let teamMembers = await User.list({
                role: {
                    $in: ["admin", "root", "agent"]
                }
            })
            const message = "Your request is accepted by the system, One of our correspondent will reach you soon. Keep checking your inbox/spam folders of email or this section of dashboard for status."
            const data = await supportController.create({
                subject,
                issueRaisedBy,
                description,
                category,
                department,
                attachments,
                tags,
                priority
            })
            // let user = await User.read(req.user._id);
            let toUser = await getMailer(
                "support",
                "ticket-created-user",
                {
                    user: issueRaisedBy,
                    data
                }
            )
            await sendMail(
                { origin: req.origin, "content-type": "application/json" },
                issueRaisedBy.email,
                "My Health Opinions: Support Ticket Created",
                toUser.data
            )
            let toTeam = await getMailer(
                "support",
                "ticket-created-team",
                {
                    user: issueRaisedBy,
                    data
                }
            )

            for (let index = 0; index < teamMembers.length; index++) {
                const member = teamMembers[index];
                await sendMail(
                    { origin: req.origin, "content-type": "application/json" },
                    member.mail,
                    "My Health Opinions: Support Ticket Created",
                    toTeam.data
                )
            }
            return { message, data };
        },
        supportController
    ))
router
    .route('/:id')
    .get(expressRoute(
        async req => {
            let message = "";
            let data = await ownTicket(req)
            return { message, data }
        },
        supportController
    ))
    .post(expressRoute(
        async req => {

        },
        supportController
    ))
    .put(expressRoute(
        async req => {

        },
        supportController
    ))
    .patch(expressRoute(
        async req => {

        },
        supportController
    ))
    .delete(expressRoute(
        async req => {
            let data = [];
            let message = "Successfully deleted";
            if (req.supportScope) throw new Error("Ticket not found.");

            await supportController.delete(req.params.id);
            return { message, data }
        },
        supportController
    ))
router
    .route('/:id/reply')
    .get(expressRoute(
        async req => {
            let ticket = await ownTicket(req)
            let [message, data] = ["",
                await supportController.conversation(ticket)
            ];
            return { message, data }
        },
        supportController
    ))
    .post(expressRoute(
        async req => {
            let [message, data] = ["", []];
            return { message, data }
        },
        supportController
    ))
    .put(expressRoute(
        async req => {
            let ticket = await ownTicket(req)
            let [message, data] = [
                "",
                await supportController.reply(ticket, req.body)
            ];
            // the reply is saved; a mail service that is down must not turn it into an error for the member (#101)
            try {
                let toUser = await getMailer(
                    "support",
                    "ticket-updated-user",
                    {
                        user: ticket.issueRaisedBy,
                        reply: data,
                        repliedBy: req.user
                    }
                )


                await sendMail(
                    { origin: req.origin, "content-type": "application/json" },
                    ticket.issueRaisedBy.email,
                    "Re: My Health Opinions: Support Ticket Created",
                    toUser.data
                )
                User.request = req;
                let teamMembers = await User.list({
                    role: {
                        $in: ["admin", "root", "agent"]
                    }
                })
                let toTeam = await getMailer(
                    "support",
                    "ticket-updated-team",
                    {
                        user: ticket.issueRaisedBy,
                        reply: data,
                        repliedBy: req.user
                    }
                )
                for (let index = 0; index < teamMembers.length; index++) {
                    const member = teamMembers[index];
                    await sendMail(
                        { origin: req.origin, "content-type": "application/json" },
                        member.mail,
                        "My Health Opinions: Support Ticket Created",
                        toTeam.data
                    )
                }
            } catch (error) {
                console.error("support reply mail:", error.message);
            }

            return { message, data }
        },
        supportController
    ))
    .patch(expressRoute(
        async req => {
            let [message, data] = ["", []];
            return { message, data }
        },
        supportController
    ))
    .delete(expressRoute(
        async req => {
            let [message, data] = ["", []];
            return { message, data }
        },
        supportController
    ))
export default router;