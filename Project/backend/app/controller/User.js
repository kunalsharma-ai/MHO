
Date.prototype.isMinor = function (cn = "IN") {
    let today = new Date();
    let age = (today - this) / (365.25 * 24 * 3600 * 1000);
    return age < 18
}

import { CrudController, Mutate } from "../../utils/index.js";
import {
    User as userModel,
    Invites as invitesModel,
    Answers,
    Response,
    Reward
} from "../model/index.js";
import fs from "fs"
import { joinProblem, identityKeys } from "../../utils/signupGuard.js";
class User extends CrudController {
    fixUserIssue() {
        super.request = {
            ...this.request,
            user: {
                _id: null
            }
        }
    }
    async login({ phone, mail, password }) {
        let user = await super.list({
            $or: [
                { phone: phone?.match(/\d+/g).join("") },
                { mail }
            ]
        });
        if (user.length !== 1) throw new Error(`${!phone ? "E-Mail id" : "Phone no."} or Password is invalid`)
        let temp = await userModel.findById(user[0]._id).select("+role");
        // deleted from MADP (admin/members.js): no sign-in until an admin restores the account
        if (temp?.memberStatus === "deleted") throw new Error("This account does not exist.");
        // held or deactivated from MADP (admin/members.js setStatus)
        if (["suspended", "banned", "closed"].includes(temp?.memberStatus)) throw new Error("This account is not active. Please contact support.");
        let response = await temp.verifyPassword(password);
        if (response) {
            return temp;
        }
        throw new Error(`${!phone ? "E-Mail id" : "Phone no."} or Password is invalid`)
    }
    async list(query = {}, populateFields = null, sort = {}, project = null) {
        console.log(query)
        return await super.list(query, populateFields, sort, project)
    }
    async create(data) {
        this.fixUserIssue();
        // One person, one account, in every brand: no second sign-up with the same e-mail (+tags and Gmail dots
        // included) or mobile, and no temporary inbox. A Teen's own phone is optional and often a parent's.
        const teen = /minor|teen/i.test(String(data?.category || ""));
        const problem = await joinProblem(userModel.collection, { mail: data?.mail, phone: teen ? null : data?.phone });
        if (problem) throw new Error(problem.message);
        invitesModel.updateMany({
            email: data.mail
        }, {
            isActive: false
        })
        return await super.create(data)
    }
    async update(id, data) {
        this.fixUserIssue();
        // keep the one-person keys in step when an update writes the e-mail or phone directly
        if (data && typeof data === "object") {
            const k = identityKeys({ mail: data.mail, phone: data.phone });
            if (typeof data.mail === "string") data = { ...data, mailKey: k.mailKey || undefined };
            if ("phone" in data) data = { ...data, phoneKey: k.phoneKey || undefined };
        }
        return await super.update(id, data);
    }
    async read(id) {
        // this brand's members only (all three brands share one database)
        let temp = Mutate(await userModel.findOne(this.byId(id)).select("+role"))
        if (!temp) throw new Error("Item not found");
        let dob = new Date(temp.dob);
        const fullname = temp?.fullName ?? null;
        return { ...temp, isMinor: dob.isMinor(), fullname };
    }
    async delete(id) {
        this.fixUserIssue();
        return await super.delete(id);
    }
    async setPassword(user, password) {
        let temp = await super.read(user);
        return await temp.setPassword(password);
    }
    async changePassword(currentPassword, newPassword) {
        let user = await super.read(this.request.user._id);
        return await user.changePassword(currentPassword, newPassword)
    }
    async addInvites(emails) {
        for (let index = 0; index < emails.length; index++) {
            const email = emails[index];
            let invite = await invitesModel.create({
                invitedBy: this.request.user._id,
                email,
                isActive: true,
                isDeleted: false,
                origin: this.request.origin
            })
            await invite.save();
        }
        return true;
    }
    async invitedUsers() {
        const temp = await invitesModel.find({
            ...this.commonFilters,
            invitedBy: this.request.user._id,
            isActive: {
                $in: [true, false]
            }
        }, {
            createdAt: -1,
            email: 1,
            isActive: 1,

        })
        return temp;
    }
    async summary() {
        let summary = Mutate(await userModel.aggregate([
            {
                $match: {
                    ...this.commonFilters
                }
            },
            {
                $group: {
                    _id: "$category",
                    value: {
                        $sum: 1
                    }
                }
            },
            {
                $project: {
                    label: "$_id",
                    value: 1,
                    _id: 0
                }
            }
        ]))
        summary.unshift({
            label: "Total Panelists",
            value: summary.reduce((a, c) => {
                a += Number(c.value);
                return a;
            }, 0)
        })
        return summary;
    }
    async changeCategory(newCategory) {
        let user = await super.read(this.request.user._id);
        user.category = newCategory;
        return await user.save();
    }
    async changePaymentMethod(paymentMethod) {
        return await super.update(this.request.user._id, { paymentMethod });
    }
    async refreshUser(data) {
        await Answers.deleteMany({
            ...data
        })
        await Response.deleteMany({
            ...data
        })
        await Reward.deleteMany({
            ...data
        })
        console.log(data)
    }
}

export default new User(userModel)