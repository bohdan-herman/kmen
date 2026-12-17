-- "Pro koho" (04-screens §11.1): an optional note the owner gives an
-- invitation, shown only to owners in the pending list. Not part of
-- app.invitation_preview(), so the invited person never sees it.

-- AlterTable
ALTER TABLE "invitations" ADD COLUMN "label" TEXT;

ALTER TABLE public.invitations ADD CONSTRAINT invitations_label_chk
  CHECK (label IS NULL OR char_length(btrim(label)) BETWEEN 1 AND 80);
