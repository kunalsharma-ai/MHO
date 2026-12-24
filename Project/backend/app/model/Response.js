import mongoose from "mongoose";
import mongooseModel from "../../utils/mongooseModel.js"; // adjust path as needed

export default mongooseModel(
    "Response",
    {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        survey: {
            name: { type: String },
            slug: { type: String },
        },
        timeline: {
            start: { type: Date },
            end: { type: Date,required:false,default:null },
        },
        telemetry: [
            {
                key: { type: String },
                value: { type: String }
            }
        ],
        status: {
            type: String,
            trim: true,
            lowercase: true,
            default:"dropout"
        },
        loi: {
            type: Number,
            default: 0
        },
        source: {
            type: String
        },
        points: {
            type: Number,
            required:true,
            default:0
        },
        // the member's 1 to 5 stars from the status page (PUT /api/v1/survey/response)
        rating: {
            type: Number
        },
        ratedAt: {
            type: Date
        }
    },
    [
        [
            {
                "survey.slug":1,
                user:1
            },
            {
                unique:1
            }
        ],
        // MADP changes feed pages by (origin, updatedAt, _id)
        [{ origin: 1, updatedAt: 1, _id: 1 }]
    ],
    {
        methods: {
            async complete() {
                if (![null, "", "dropout"].includes(this.students)) throw new Error("Unable to change status of your response");
                this.status = "complete"
                await this.save()
                return this;
            },
            async terminate() {
                if (![null, "", "dropout"].includes(this.students)) throw new Error("Unable to change status of your response");
                this.status = "terminate"
                await this.save()
                return this;
            },
            async overquota() {
                if (![null, "", "dropout"].includes(this.students)) throw new Error("Unable to change status of your response");
                this.status = "overquota"
                await this.save()
                return this;
            }
        }
    }
);

