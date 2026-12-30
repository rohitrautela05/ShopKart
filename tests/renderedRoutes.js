// Match the running app's actual Express 5 layers, including nested routers and method overrides.
// This never submits a mutation. Navigation probes stay in the temporary browser context.
function registered(layers,path,method) {
    for (const layer of layers) {
        if (!layer.route && !layer.handle?.stack) continue;
        for (const match of layer.matchers) {
            const hit=match(path);
            if (!hit) continue;
            if (layer.route?.methods[method]) return true;
            if (layer.handle?.stack && registered(layer.handle.stack,path.slice(hit.path.length) || "/",method)) return true;
        }
    }
    return false;
}

module.exports=function renderedRoutes(page,role,origin,failures) {
    const links=new Map(),forms=new Set();
    const stack=require("../app").router.stack;
    page.on("response",response=>{
        const url=new URL(response.url());
        if (url.origin===origin && response.request().resourceType()!=="document" && response.status()>=400) {
            failures.push(role+" asset or request "+url.pathname+" returned "+response.status());
        }
    });
    async function collect(key) {
        const entries=await page.evaluate(()=>[
            ...[...document.querySelectorAll("a[href]")].map(a=>({href:a.href,fragment:a.getAttribute("href").startsWith("#"),
                exists:a.hash && !!document.getElementById(a.hash.slice(1))})),
            ...[...document.forms].filter(f=>f.method!=="dialog").map(f=>({href:new URL(f.getAttribute("action") || location.href,location.href).href,method:f.method})),
            ...[...document.querySelectorAll("[formaction]")].map(b=>({href:b.formAction,method:b.getAttribute("formmethod") || b.form.method}))
        ]);
        for (const e of entries) {
            const url=new URL(e.href,origin);
            if (e.fragment) {
                if (!e.exists) failures.push(key+" broken page anchor "+url.hash);
                continue;
            }
            if (!e.method && ["mailto:","tel:"].includes(url.protocol)) continue;
            if (url.origin!==origin || url.searchParams.has("_csrf")) {
                failures.push(key+" unexpected destination or token in URL");
                continue;
            }
            const method=e.method==="post" ? (url.searchParams.get("_method") || "post").toLowerCase() : "get";
            if (!registered(stack,url.pathname,method)) failures.push(key+" missing "+method+" "+url.pathname);
            if (e.method) forms.add(method+" "+url.pathname);
            else links.set(url.pathname+url.search,key);
        }
    }
    async function verify() {
        for (const [path,key] of links) {
            const response=await page.request.get(path,{maxRedirects:0});
            const status=response.status();
            if (status>=300 && status<400) {
                const location=response.headers().location;
                const target=new URL(location,origin);
                if (target.origin!==origin || !registered(stack,target.pathname,"get")) failures.push(key+" invalid redirect from "+path.split("?")[0]);
            } else if (status!==200) failures.push(key+" link "+path.split("?")[0]+" returned "+status);
            await response.dispose();
        }
        return {links:links.size,forms:forms.size};
    }
    return {collect,verify};
};
