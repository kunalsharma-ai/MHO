import mongoose from "mongoose";
import { mongooseModel } from "../../utils/index.js";

export default mongooseModel(
    "Profile",
    {
        name: {
            type: String,
            required: true,
            trim: true,
            lowercase: true
        },
        slug: {
            type: String,
            required: true,
            trim: true,
            lowercase: true,
        },
        icon: {
            type: String,
        },
        pages:[],
        // primary profiles (basic, financial, educational, professional) are answered first; once all of them are
        // complete every other profile of the panel opens at the same time (lib/primary.js). Unset = by name.
        primary: {
            type: Boolean,
        },
        // points credited when the member completes this profile (lib/points.js); unset = the panel default
        points: {
            type: Number,
            min: 0,
        },
        // when a profile made in MADP was first switched on; null until then, missing on every other profile
        openedAt: { type: Date },
        category: {
            type: String,
            required: true,
            trim: true,
            lowercase: true
        },
        // MADP super admin console: about how many minutes the profile takes (set on the Profiles screen)
        estimatedMinutes: { type: Number, default: null, min: 1 },
    },
    [
        [
            {
                name: 1,
                category: 1,
                origin: 1
            },
            {
                unique: true
            }
        ],
        [
            {
                slug: 1,
                category: 1,
                origin: 1
            },
            {
                unique: true
            }
        ]
    ],

)