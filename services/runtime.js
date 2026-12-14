const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");

function install(app) {
    app.locals.accepting = false;
    app.use((req,res,next) => {
        const started = performance.now();
        const id = randomUUID();
        res.setHeader("X-Request-Id",id);
        res.on("finish", () => {
            if (process.env.NODE_ENV !== "production" || req.path.startsWith("/health")) return;
            console.log(JSON.stringify({event:"request",id,method:req.method,
                route:req.route?.path || "unmatched",status:res.statusCode,
                elapsedMs:Math.round(performance.now()-started)}));
        });
        next();
    });
    app.get(["/health","/health/live"],(req,res) => res.send("OK"));
    app.get("/health/ready",async (req,res) => {
        res.set("Cache-Control","no-store");
        if (app.locals.accepting && mongoose.connection.readyState === 1) {
            try {
                await mongoose.connection.db.command({ping:1},{timeoutMS:1500});
                if (app.locals.accepting) return res.json({ready:true});
            } catch { /* readiness remains false until the primary responds */ }
        }
        res.status(503).json({ready:false});
    });
    app.use((req,res,next) => {
        if (!app.locals.accepting || mongoose.connection.readyState !== 1) {
            return res.set("Retry-After","5").status(503).send("Store temporarily unavailable.");
        }
        next();
    });
}

module.exports = { install };
