import express from "express";
import authRouter from "./api/Auth.js";
import categoryRouter from "./api/Category.js";
import questionRouter from "./api/Question.js";
import optionRouter from "./api/Option.js";
import optionsRouter from "./api/options.js";
import surveyRouter from "./api/Survey.js";
import profileRouter from "./api/Profile.js";
import ansRouter from "./api/Answers.js";
import userRouter from "./api/User.js";
import feasibilityRouter from "./api/Feasibility.js";
import projectRouter from "./api/ProjectLaunch.js";
import supportRouter from "./api/Support.js";
import alertsRouter from "./api/Alerts.js";
import helpdeskRouter from "./api/Helpdesk.js";
import forgotPassword from "./api/forgotPassword.js";
import meResponse from "./api/Response.js";
import llmRouter from "./api/llm.js"
import batchRouter from "./api/Batch.js"
import rewardsRouter from "./api/Reward.js";
import geoRouter from "./api/Geo.js";
import enquiryRouter from "./api/Enquiry.js";
import { socials as socialsRouter, follow as followRouter } from "./api/Socials.js";

import { parentPage } from "../member/connect.js";
import { workerFile } from "../member/connectWorker.js";
import { isAuthenticated } from "../../utils/index.js";
import { requireAdmin } from "../../utils/access.js";
import { bindRequest } from "../../utils/requestContext.js";
import { securityHeaders, sanitizeInput } from "../../utils/security.js";

import meRouter from "./api/Me.js";
import changeEmail from "./api/changeEmail.js"
import emailValidatorRouter from "./api/EmailValidator.js";
import contentRouter from "./api/Content.js";
import accountRouter from "./api/Account.js";
import meJourneyRouter from "./api/MeJourney.js";
import guardianRouter from "./api/Guardian.js";
import changesRouter from "./api/Changes.js";
import contractRouter from "./api/Contract.js";
import adminRouter from "../admin/routes.js";
import testimonialRouter from "./api/Testimonial.js";
const router = express.Router();
router
    // every answer gets the browser security headers; member routes run in their own request context (so two
    // requests can't swap brands or members while they wait for the database) and never see code-running Mongo
    // operators
    .use(securityHeaders)
    .use("/api/v1", bindRequest, sanitizeInput)
    // .use("/api/v1/llm", llmRouter)
    // the visitor's country for pre-filling forms when /api/v1/get-country (security service) is not reachable
    // "can this e-mail be used to join?" for the sign-up and change-of-e-mail forms (temporary inbox, mail server)
    .use("/api/v1/validator", emailValidatorRouter)
    .use("/api/v1/geo", geoRouter)
    // the website's Live help chat and Contact form: a ticket plus a mail to the support team (#100)
    .use("/api/v1", enquiryRouter)
    // the page behind the link in the mail to a teen's parent (no sign-in, one-parent token)
    .get("/api/v1/connect-parent", parentPage)
    .post("/api/v1/connect-parent", parentPage)
    // SampConnect's notifications in the browser: a worker and its picture, nothing of a member
    .get("/api/v1/connect-push/:file", workerFile)
    // follow MHO on social media for bonus points: the pages, the member's requests and the admin's decision
    .use("/api/v1/testimonial", testimonialRouter)
    .use("/api/v1/socials", socialsRouter)
    .use("/api/v1/follow-social", followRouter)
    .use("/api/v1/answers", ansRouter)
    .use("/api/v1/auth", authRouter)
    .use("/api/v1/category", categoryRouter)
    .use("/api/v1/survey", surveyRouter)
    .use("/api/v1/question", questionRouter)
    .use("/api/v1/option", optionRouter)
    .use("/api/v1/options", optionsRouter)
    .use("/api/v1/content", contentRouter)
    .use("/api/v1/user", userRouter)
    .use("/api/v1/profile", profileRouter)
    .use("/api/v1/forgot-password", forgotPassword)
    .use("/api/v1/change-email", changeEmail)
    .use("/api/v1/feasibility", feasibilityRouter)
    // projects and scheduled e-mail batches are admin tools (project-dev had no sign-in at all)
    .use("/api/v1/project-dev", requireAdmin, projectRouter)
    .use("/api/v1/rewards", isAuthenticated, rewardsRouter)
    .use("/api/v1/account", accountRouter)
    .use("/api/v1/guardian", isAuthenticated, guardianRouter)
    .use("/api/v1/me", isAuthenticated, meJourneyRouter)
    .use("/api/v1/me", isAuthenticated, meRouter)
    .use("/api/v1/response", isAuthenticated, meResponse)
    .use("/api/v1/support", isAuthenticated, supportRouter)
    // messages the team sends members from MADP (Portal messages): the bell and the Messages page
    .use("/api/v1/alerts", isAuthenticated, alertsRouter)
    // Help desk answered by MADP's automated support (member/helpdesk.js); off until MADP links it over the panel token
    .use("/api/v1/helpdesk", isAuthenticated, helpdeskRouter)
    .use("/api/v1/project", requireAdmin, projectRouter)
    .use("/api/v1/batch", requireAdmin, batchRouter)
    // MADP (the audience platform) reads MHO through the Panel API Contract with an integrated-app token made on
    // /admin/apps: discovery, and the changed-since feeds. Admin and app tokens only.
    .use("/api/v1/contract", contractRouter)
    // MADP super admin console: members, question bank and profiles of this brand (admin/routes.js). Admin or app token.
    .use("/api/v1/admin", adminRouter)
    .use("/api/v1/changes", changesRouter)


// router
//     .use("/api/v1/respondent",respondentRouter)
export default router;