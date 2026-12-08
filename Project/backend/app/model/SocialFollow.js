import mongoose from "mongoose";
import { mongooseModel } from "../../utils/index.js";

// A member's "I follow MHO on <platform>" request: their handle and a screenshot. An admin approves or rejects it on
// /admin/socials ("Manage Reward Requests"); an approved request credits the platform's points in the Reward ledger once.
export default mongooseModel(
    "SocialFollow",
    {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        platform: { type: String, required: true, trim: true, lowercase: true },
        socialId: { type: String, required: true, trim: true, maxlength: 200 },
        screenshot: { type: String, trim: true, default: "" },
        status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
        points: { type: Number, default: 50 },
        decidedAt: { type: Date },
        decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        // set when the decision is made from MADP (app/admin/socialfollows.js): the MADP admin and their reason
        decidedByAdmin: { type: String, trim: true, maxlength: 100 },
        reason: { type: String, trim: true, maxlength: 500 },
    },
    [[{ origin: 1, user: 1, platform: 1 }], [{ origin: 1, status: 1, createdAt: -1 }]],
);
