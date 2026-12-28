import { uploadSignedProfileImage } from "./mediaAuth";

// Production Web et Android utilisent la seule API média vérifiée: signature
// serveur puis transfert direct vers Cloudinary sans jeton Firebase externe.
export async function uploadProfileImage(file: File, userId: string): Promise<string> {
  return uploadSignedProfileImage(file,userId);
}
