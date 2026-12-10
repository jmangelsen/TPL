import express from "express";
import cors from "cors";
import { initializeApp } from "firebase/app";
import { collection, doc, getFirestore, setDoc } from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json" with { type: "json" };
import { subscriberFields } from "../server/subscriberFields.ts";

const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId);

const app = express();

app.use(express.json());
app.use(cors({
  origin: "*",
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "User-Agent", "Accept"],
}));

app.post("/api/subscribe", async (req, res) => {
  const { email } = req.body ?? {};
  if (!email) {
    return res.status(400).json({ error: "Email is required" });
  }

  try {
    await setDoc(doc(db, "subscribers", email), subscriberFields(req.body));
    res.status(200).json({ message: "Subscription successful" });
  } catch (error) {
    console.error("Error adding subscriber to Firestore:", error);
    res.status(200).json({ message: "Subscription successful or already subscribed" });
  }
});

app.post("/api/reports/request", async (req, res) => {
  const { persona, name, email, organization, instructions } = req.body ?? {};
  if (!persona || !name || !email || !organization || !instructions) {
    return res.status(400).json({ error: "All fields are required" });
  }

  try {
    await setDoc(doc(collection(db, "report_requests")), {
      persona,
      name,
      email,
      organization,
      instructions,
      status: "new",
      date: new Date().toISOString(),
      reviewedAt: null,
      reviewedBy: null,
      notes: "",
    });
    res.status(200).json({ message: "Request received successfully" });
  } catch (error) {
    console.error("Error storing report request:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default app;
