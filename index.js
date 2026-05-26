import express from "express";
import bodyParser from "body-parser";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";

import webRoutes from "./routes/webRoutes.js";
import registerRouter from "./routes/register.js";
import authRoutes from "./routes/authRoutes.js";
import dashboardRoutes from "./routes/dashboardRoutes.js";
import produkRoutes from "./routes/dashControllerProdukt.js";
import { bindUserToLocals, enforceActiveSession } from "./middleware/auth.js";
import { restoreSessionFromRememberMe } from "./middleware/rememberMe.js";
import pool from "./db.js";

dotenv.config({ override: true });

const app = express();

app.set('trust proxy', 1);

// utils biar __dirname bisa dipakai di ES Module
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Middleware
app.use(bodyParser.urlencoded({ extended: true }));
app.use(express.static("public"));
app.use(express.json());

// session untuk auth
const sessionSecret = process.env.SESSION_SECRET;
const PgSession = connectPgSimple(session);

app.use(
  session({
    store: new PgSession({
      pool,
      tableName: "session",
      createTableIfMissing: true,
    }),
    name: "sid",
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      maxAge: 1000 * 60 * 60 * 5,
    },
  })
);

app.use(restoreSessionFromRememberMe);
app.use(enforceActiveSession);

// inject user ke setiap view
app.use(bindUserToLocals);

// set ejs + custom folder view
app.set("view engine", "ejs");

const viewDirectories = [
  path.join(__dirname, "front-end", "web-all-akses"),
  path.join(__dirname, "front-end", "dashboard"),
];

app.set("views", viewDirectories);

// api
app.use(produkRoutes);

// web
app.use("/", webRoutes);
app.use("/register", registerRouter);
app.use("/login", authRoutes);
app.use("/dashboard", dashboardRoutes);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server is running on http://localhost:${PORT}`);
});


