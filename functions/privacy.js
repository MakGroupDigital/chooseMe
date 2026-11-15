/**
 * Confidentialité des profils (Choose-Me, 15/11/2026).
 * Les profils users/{uid} et user/{uid} sont publics : l'e-mail et le téléphone
 * sont déplacés automatiquement vers users/{uid}/private/contact (lisible par le
 * propriétaire et les admins uniquement), même s'ils sont écrits par une ancienne
 * version de l'appli.
 */
const functions = require("firebase-functions");
const admin = require("firebase-admin");

const CONTACT_FIELDS = ["email", "mail", "phoneNumber", "phone_number", "phone", "telephone"];

async function moveContactToPrivate(change, uid) {
  if (!change.after.exists) return null;
  const data = change.after.data() || {};
  const present = CONTACT_FIELDS.filter((k) => data[k] !== undefined);
  if (present.length === 0) return null;

  const db = admin.firestore();
  const contact = {};
  const email = data.email || data.mail;
  const phone = data.phoneNumber || data.phone_number || data.phone || data.telephone;
  if (typeof email === "string" && email.trim()) contact.email = email.trim();
  if (typeof phone === "string" && phone.trim()) contact.phoneNumber = phone.trim();

  const removal = {};
  present.forEach((k) => { removal[k] = admin.firestore.FieldValue.delete(); });

  const batch = db.batch();
  if (Object.keys(contact).length) {
    batch.set(db.doc(`users/${uid}/private/contact`), {
      ...contact,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
  }
  batch.update(change.after.ref, removal);
  await batch.commit();
  return null;
}

exports.protectUserContact = functions
  .region("us-central1")
  .firestore.document("users/{uid}")
  .onWrite((change, context) => moveContactToPrivate(change, context.params.uid));

exports.protectLegacyUserContact = functions
  .region("us-central1")
  .firestore.document("user/{uid}")
  .onWrite((change, context) => moveContactToPrivate(change, context.params.uid));
