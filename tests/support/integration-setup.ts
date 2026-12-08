import { config as loadDotenv } from "dotenv";

// Local runs read the tooling URLs from `.env.db`; CI sets them in the job.
loadDotenv({ path: ".env.db", quiet: true });
