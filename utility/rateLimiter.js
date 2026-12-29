const {problem}=require("./httpFeedback");

function createRateLimiter({windowMs=15*60*1000,max=10,message}) {
    const hits=new Map();
    const timer=setInterval(()=>{
        const now=Date.now();
        for (const [key,record] of hits) if (now>=record.resetTime) hits.delete(key);
    },5*60*1000);
    timer.unref();

    const limiter=(req,res,next)=>{
        // Express applies the deployment's trust-proxy policy when determining req.ip.
        const ip=req.ip || req.socket.remoteAddress;
        const now=Date.now();
        const previous=hits.get(ip);
        const record=previous && now<previous.resetTime ? previous : {count:0,resetTime:now+windowMs};
        record.count++;
        hits.set(ip,record);
        if (record.count<=max) return next();
        const retryAfter=Math.max(1,Math.ceil((record.resetTime-now)/1000));
        res.set("Retry-After",String(retryAfter));
        return problem(req,res,429,message,{retryAfter});
    };
    limiter.reset=()=>hits.clear();
    limiter.getHits=()=>hits;
    return limiter;
}

const authLimiter=createRateLimiter({max:10,message:"Too many sign-in attempts. Wait up to 15 minutes before trying again."});
const passwordLimiter=createRateLimiter({max:8,message:"Too many password changes. Wait up to 15 minutes before trying again."});
module.exports={createRateLimiter,authLimiter,passwordLimiter};
