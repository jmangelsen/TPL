import type { NextFunction, Request, Response } from "express";
import { Router } from "express";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import admin from "firebase-admin";

export interface TestFitAdmin {
  uid: string;
  email: string;
}

export type TestFitRequest = Request & { testFitAdmin?: TestFitAdmin };

/**
 * Admin gate for /api/testfit. Verifies a Firebase ID token with the Admin SDK,
 * then allows the request only when users/{uid}.role == "admin" or admins/{email}
 * exists for a verified email. VITE_ADMIN_EMAILS is a client bundle list and is
 * not consulted. A missing token, a bad token, or a failed role lookup is a denial.
 */
export function requireTestFitAdmin(firestoreDatabaseId: string) {
  return async (req: TestFitRequest, res: Response, next: NextFunction) => {
    const header = req.get("authorization") || "";
    const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
    if (!match) {
      res.status(401).json({ error: "A Firebase ID token is required." });
      return;
    }

    let uid = "";
    let email = "";
    let emailVerified = false;
    try {
      const decoded = await getAuth().verifyIdToken(match[1]);
      uid = decoded.uid;
      email = (decoded.email || "").trim().toLowerCase();
      emailVerified = decoded.email_verified === true;
    } catch {
      res.status(401).json({ error: "The ID token could not be verified." });
      return;
    }

    try {
      const db = getFirestore(admin.app(), firestoreDatabaseId);
      const userSnap = await db.collection("users").doc(uid).get();
      const roleAdmin = userSnap.exists && userSnap.data()?.role === "admin";
      let listAdmin = false;
      if (!roleAdmin && email && emailVerified) {
        const adminSnap = await db.collection("admins").doc(email).get();
        listAdmin = adminSnap.exists;
      }
      if (!roleAdmin && !listAdmin) {
        res.status(403).json({ error: "Access pending." });
        return;
      }
      req.testFitAdmin = { uid, email };
      next();
    } catch {
      res.status(503).json({ error: "Admin check could not be completed." });
    }
  };
}

/**
 * Mount for every future /api/testfit route. Handlers added later go on this
 * router, after the admin middleware. Nothing here writes a placement.
 */
export function testFitRouter(firestoreDatabaseId: string) {
  const router = Router();
  router.use(requireTestFitAdmin(firestoreDatabaseId));
  router.use((_req, res) => {
    res.status(404).json({ error: "No test-fit API route is implemented yet." });
  });
  return router;
}
