import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-database.js";

// Reemplaza todo este objeto con el firebaseConfig que copiaste
// (puedes dejar measurementId aunque no usemos Analytics)
const firebaseConfig = {
  apiKey: "AIzaSyAckq0ogssKu8g09HvImCP44VexfLUtjqw",
  authDomain: "rockola-digital-abf22.firebaseapp.com",
  databaseURL: "https://rockola-digital-abf22-default-rtdb.firebaseio.com",
  projectId: "rockola-digital-abf22",
  storageBucket: "rockola-digital-abf22.firebasestorage.app",
  messagingSenderId: "21024506828",
  appId: "1:21024506828:web:3add847c57d69785335369",
  measurementId: "G-2ZE2X37FZE"

};

const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);