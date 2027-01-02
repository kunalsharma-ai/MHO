import mongoose from "mongoose";
import dns from "dns";
import bcrypt from "bcryptjs";
import { promisify } from "util";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { mongooseModel } from "../../utils/index.js";
import { startScoreFor } from "../../utils/qualityStart.js";
import { mailKey, phoneKey } from "../../utils/signupGuard.js";

const resolveMx = promisify(dns.resolveMx);

export default mongooseModel(
  "User",
  {
    respondentID: {
      type: String,
    },
    qualityScore: {
      type: Number,
      default: 100,
      min: [0, "Minimum score should not go below zero"],
      // the brand's scale is 200 unless MADP set another (utils/qualitySettings.js, at most 1000)
      max: [1000, "Quality score cannot exceed 1000"],
    },
    // profiles and surveys already counted in the quality score (lib/qualityCredit.js), once MADP set the settings
    qualityCredited: { type: [String], default: undefined, select: false },
    category: {
      type: String,
      required: [
        true,
        "Please select if you are medical professional, caregiver or a patient.",
      ],
    },
    name: {
      salutation: {
        type: String,
        trim: true,
        enum: ["Mr.", "Ms.", "Mrs.", "Dr.", "Prof.", "Mx."],
      },
      first: {
        type: String,
        trim: true,
        required: [true, "Firstname is required"],
      },
      middle: {
        type: String,
        trim: true,
        default: "",
      },
      last: {
        // optional since the 2026-11 registration redesign (first name is the only required name)
        type: String,
        trim: true,
        default: "",
      },
    },
    gender: {
      // asked in the Basic profile now, not at sign-up; existing members keep their value
      type: String,
      enum: ["Male", "Female", "Other"],
    },
    marketingOptIn: {
      // "Send me occasional tips and community news" at sign-up; unticked by default
      type: Boolean,
      default: false,
    },
    postalCodeApplicable: {
      // false when the member ticked "Postal code not applicable" at sign-up
      type: Boolean,
      default: true,
    },
    passwordChangedAt: {
      // login tokens issued before this moment stop working (set when the password is created or reset)
      type: Date,
      default: null,
      select: false,
    },
    // Delete from MADP (Panel API Contract 1.3.0, admin.members.delete). A delete is soft: memberStatus "deleted"
    // hides the member from MADP's lists, audiences and mailings and blocks sign-in (routes/api/Account.js, Auth.js,
    // controller/User.js login, utils/isAuthenticated.js). Nothing is erased: deletedFrom keeps the status to go back
    // to, and MADP can restore the member within 30 days (admin/members.js remove/undelete/purge). Unset means active.
    // It sits beside accountStatus (pending / active / suspended), which it does not change.
    memberStatus: { type: String, enum: ["active", "suspended", "banned", "archived", "closed", "deleted"] },
    deletedAt: { type: Date },
    deletedFrom: { type: String, trim: true },
    deletedBy: { type: String, trim: true },
    statusReason: { type: String, trim: true },
    statusChangedAt: { type: Date },
    // Set when MADP merges this account into another (admin/merge.js); the account is then closed. Undo unsets it.
    mergedInto: { type: mongoose.Schema.Types.ObjectId },
    mergedAt: { type: Date },
    accountStatus: {
      // pending: registered, email not verified / no password yet · active: email verified and password set
      type: String,
      enum: ["pending", "active", "suspended"],
      default: "pending",
    },
    dob: {
      type: Date,
      required: [true, "Date of birth is required"],
      validate: {
        validator: function (value) {
          if (!value || isNaN(new Date(value).getTime())) return false;
          const today = new Date();
          const age =
            (today - new Date(value)) / (1000 * 60 * 60 * 24 * 365.25);
          return age >= 13 && age <= 120;
        },
        message: "Date of birth must result in age between 13 and 120 years",
      },
    },
    mail: {
      type: String,
      required: [true, "Email is required"],
      // unique: [true, "You are already registered."],
      lowercase: true,
      trim: true,
      match: [
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
        "Please enter a valid email address",
      ],
      validate: {
        validator: async function (email) {
          // Extract domain
          const domain = email.split("@")[1];
          if (!domain) return false;
          if (process.env.MAIL_MX_CHECK === "false") return true; // offline test runs only
          try {
            const records = await resolveMx(domain);
            return records && records.length > 0; // has MX record
          } catch (err) {
            return false; // domain has no MX record or not resolvable
          }
        },
        message: "Please type correct email address.",
      },
    },
    phone: {
      type: String,
      // unique: [true, "Phone number is already in use by another user"],
      trim: true,
      validate: {
        validator: function (v) {
          if (!v) return false;
          const phoneNumber = parsePhoneNumberFromString(`+${v}`);
          return phoneNumber ? phoneNumber.isValid() : false;
        },
        message: (props) => `${props.value} is not a valid phone number`,
      },
      set: function (v) {
        const phoneNumber = parsePhoneNumberFromString(v);
        return phoneNumber ? phoneNumber.format("E.164") : v;
      },
    },
    timezone: {
      type: String,
      required: [true, "Timezone required"],
    },
    address: [
      {
        tag: {
          type: String,
          trim: true,
          required: [true, "Define tag for address"],
        },
        house: {
          type: String,
          trim: true,
          lowercase: true,
        },
        street: {
          type: String,
          trim: true,
          lowercase: true,
        },
        city: {
          type: String,
          trim: true,
          lowercase: true,
        },
        state: {
          type: String,
          trim: true,
          lowercase: true,
        },
        country: {
          type: String,
          trim: true,
          lowercase: true,
        },
        zipcode: {
          type: String,
          trim: true,
          lowercase: true,
        },
        gps: {
          type: {
            type: String,
            enum: ["Point"],
            default: "Point",
          },
          coordinates: {
            type: [Number],
            default: [0, 0],
          },
        },
      },
    ],
    isVerified: {
      email: {
        type: String,
        enum: ["unverified", "verified", "rejected"],
        default: "unverified",
      },
      phone: {
        type: String,
        enum: ["unverified", "verified", "rejected"],
        default: "unverified",
      },
      video: {
        type: String,
        enum: ["unverified", "verified", "rejected"],
        default: "unverified",
      },
      inPersonVisit: {
        type: String,
        enum: ["unverified", "verified", "rejected"],
        default: "unverified",
      },
    },
    // the kind of device and the system the member last used (member/device.js): nothing else about it is kept
    device: { kind: { type: String }, os: { type: String }, at: { type: Date } },
    profilePicture: {
      type: String,
      default: null,
    },
    // when the member changed their own name or mobile number on My Account (each may be changed once; after that
    // through a support ticket). Set by PATCH /api/v1/me/details.
    selfEdits: {
      name: { type: Date, default: null },
      phone: { type: Date, default: null },
    },
    notification: [
      {
        channel: { type: String, required: true },
        category: [
          {
            type: String,
          },
        ],
        identity: {
          type: String,
          required: true,
        },
      },
    ],
    referredBy: {
      type: String,
      required: false,
      default: null,
      select: false,
    },
    consent: {
      canShareVideo: { type: Boolean, default: false },
      canShareGPS: { type: Boolean, default: false },
      canAcceptPushNotification: { type: Boolean, default: false },
    },
    password: { type: String, select: false },
    origin: {
      type: String,
      required: true,
    },
    terms: [{ type: String }],
    socials: [
      {
        channel: { type: String, required: true },
        account: { type: String },
      },
    ],
    role: {
      type: String,
      default: "respondent",
      lowercase: true,
      trim: true,
      enum: ["respondent", "administrator", "root", "admin"],
      select: false,
    },
    paymentMethod: {
      method: {
        type: String,
        default: "",
      },
      details: {},
    },
    parent: {
      email: {
        type: String,
        lowercase: true,
        trim: true,
        match: [
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
          "Please enter a valid email address",
        ],
        validate: {
          validator: async function (email) {
            // Extract domain
            const domain = email.split("@")[1];
            if (!domain) return false;
            try {
              const records = await resolveMx(domain);
              return records && records.length > 0; // has MX record
            } catch (err) {
              return false; // domain has no MX record or not resolvable
            }
          },
          message: "Please type correct email address.",
        },
      },
      name: {
        salutation: {
          type: String,
          trim: true,
          enum: ["Mr.", "Ms.", "Mrs.", "Dr.", "Prof.", "Mx."],
        },
        first: {
          type: String,
          trim: true,
        },
        middle: {
          type: String,
          trim: true,
        },
        last: {
          type: String,
          trim: true,
        },
      },
      relation: {
        type: String,
        trim: true,
        lowercase: true,
        enum: ["father", "mother"],
      },
      consent: {
        type: Boolean,
        default: null,
      },
    },
    // The e-mail and mobile as one person (utils/signupGuard.js: "+tags" and Gmail dots dropped, phone with its
    // country code and without the trunk 0). Kept up to date on every save; used only to refuse a second account.
    mailKey: { type: String, select: false },
    phoneKey: { type: String, select: false },
  },
  [
    [
      {
        mail: 1,
        origin: 1,
      },
      {
        unique: true,
      },
    ],
    // MADP changes feed (GET /api/v1/changes/members) pages by (origin, updatedAt, _id)
    [{ origin: 1, updatedAt: 1, _id: 1 }],
    // one person, one account: looked up in every brand at sign-up and on a change of e-mail or mobile
    [{ mailKey: 1 }],
    [{ phoneKey: 1 }],
  ],
  {
    pre: {
      // a new member starts at the brand's starting quality score when MADP set one (utils/qualitySettings.js)
      validate: function () {
        if (this.isNew || this.isModified("mail") || this.mailKey === undefined) this.mailKey = mailKey(this.mail) || undefined;
        if (this.isNew || this.isModified("phone") || this.phoneKey === undefined) this.phoneKey = phoneKey(this.phone) || undefined;
        if (!this.isNew || this.qualityScore !== 100) return;
        const start = startScoreFor(this.origin);
        if (start !== null && start !== 100) this.qualityScore = start;
      },
    },
    virtuals: {
      fullName: function () {
        return [
          this.name.salutation,
          this.name.first,
          this.name.middle,
          this.name.last,
        ]
          .filter(Boolean)
          .join(" ");
      },
      age: function () {
        if (!this.dob) return null;
        const today = new Date();
        const dob = new Date(this.dob);
        let temp = {
          years: today.getFullYear() - dob.getFullYear(),
          month: today.getMonth() - dob.getMonth(),
          day: today.getMonth() - dob.getMonth(),
        };
        if (temp.day < 0) {
          temp.month = temp.month - 1;
          temp.day += 30;
        }
        if (temp.month < 0) {
          temp.years = temp.years - 1;
          temp.month += 12;
        }
        return temp;
      },
    },
    method: {
      verifyPassword: async function (password) {
        const user = await this.constructor
          .findById(this._id)
          .select("+password");
        if (!user.password) throw new Error("Account is inactive");
        return await bcrypt.compare(password, user.password);
      },
      setPassword: async function (password) {
        this.isVerified.email = "verified";
        this.accountStatus = "active";
        this.password = await bcrypt.hash(password, 10);
        await this.save();
        return this;
      },
      resetPassword: async function (admin, password) {
        if (
          !admin ||
          !admin.category ||
          !["admin", "superadmin", "root"].includes(admin.category)
        )
          throw new Error("Permission denined");
        this.isVerified.email = "verified";
        this.password = await bcrypt.hash(password, 10);
        await this.save();
        return this;
      },
      changePassword: async function (currentPassword, newPassword) {
        const user = await this.constructor
          .findById(this._id)
          .select("+password");
        if (!(await bcrypt.compare(currentPassword, user.password)))
          throw new Error(
            "Current password invalid. Check your password and try again.",
          );
        if (await bcrypt.compare(String(newPassword ?? ""), user.password))
          throw new Error(
            "Your new password must be different from your current password.",
          );
        this.isVerified.email = "verified";
        this.password = await bcrypt.hash(newPassword, 10);
        await this.save();
        return this;
      },
      changeRole: async function (newRole = "respondent") {
        this.role = newRole;
        await this.save();
        return this;
      },
    },
    // future scope: Generate respondentID before saving user
  },
);
