// Fill these in with your own FREE Firebase project's web config.
// Firebase console -> Project settings -> General -> "Your apps" -> Web app.
// This uses only the Firestore free "Spark" tier - no billing account needed
// as long as usage stays within the free quotas (plenty for a family circle).
export const firebaseConfig = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.appspot.com",
  messagingSenderId: "YOUR_SENDER_ID",
  appId: "YOUR_APP_ID",
};

// Any string works here as long as every family member's app uses the SAME
// circle ID - this is how everyone's location pings land in the same place.
// For a private family setup this is enough; there is no separate login
// step in this MVP (see design document, section on auth for a future phase).
export const CIRCLE_ID = "phani-family-circle";
