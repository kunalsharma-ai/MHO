"use client";
import { Form } from "@/components";
import { Page } from "@/util";
import { Grid, FormControl } from "@mui/material";

// The storage service's upload route for this file's type (#78): images to /upload/image, PDFs to /upload/pdf. It has no
// Word route, so DOC / DOCX go to /upload/questionnaire, which keeps any file as it is.
export function uploadRouteFor(file) {
  const ext = String(file?.name || "").split(".").pop().toLowerCase();
  const type = String(file?.type || "");
  if (type.startsWith("image/") || ["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) return { url: "/api/v1/upload/image" };
  if (type === "application/pdf" || ext === "pdf") return { url: "/api/v1/upload/pdf" };
  return { url: "/api/v1/upload/questionnaire", fields: { pid: "profile-documents" } };
}

export default function DocumentElement({ question, form }) {
  return (
    <Grid
      size={{ xs: 12, md: Number(question?.size) }}
      alignSelf="flex-end"
      sx={{
        px: 2,
        py: 1,
      }}
    >
      <FormControl fullWidth required={question.required}>
        <Page.Text sx={{ fontWeight: 600, mb: 0.5, color: "primary.main" }}>
          {question.label}{" "}
          {question.required && (
            <span style={{ color: "red", fontWeight: 600 }}>*</span>
          )}
        </Page.Text>
        <Form.Upload
          endpoint={uploadRouteFor}
          name={question.name}
          control={form.control}
          form={form}
          rules={{
            required: question.required ? "This field is required" : false,
          }}
          // PDF, Word and images (#75), each to its storage route (#78); no "image" in here, so images aren't cropped
          accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp"
        />
      </FormControl>
    </Grid>
  );
}
