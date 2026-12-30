// Preserve the existing flash session shape across upgrades. Consume messages
// only when a page renders, so background JSON calls and redirects cannot eat them.
module.exports = function messages(req,res,next) {
    res.locals.error=[];
    res.locals.success=[];
    req.flash=(kind,message)=>{
        if (!req.session || !["error","success"].includes(kind)) return;
        const queue=req.session.flash ||= {};
        const rows=queue[kind] ||= [];
        rows.push(String(message));
        if (rows.length>5) rows.shift();
    };
    const render=res.render.bind(res);
    res.render=(...args)=>{
        const pending=req.session?.flash;
        if (pending) {
            for (const kind of ["error","success"]) {
                if (Array.isArray(pending[kind])) res.locals[kind].unshift(...pending[kind].slice(-5));
            }
            delete req.session.flash;
        }
        return render(...args);
    };
    next();
};
