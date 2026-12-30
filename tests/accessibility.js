const axePath=require.resolve("axe-core/axe.min.js");

// Analyze the actual page with all local fonts and CSS loaded. Leave user data out of reports.
module.exports=async function scan(page,key,width) {
    if (!await page.evaluate(()=>Boolean(window.axe))) await page.addScriptTag({path:axePath});
    const result=await page.evaluate(async()=>{
        const {violations,incomplete}=await window.axe.run(document,{
            runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa","wcag22aa","best-practice"]},
            resultTypes:["violations","incomplete"]
        });
        const compact=rules=>rules.map(rule=>({
            id:rule.id,count:rule.nodes.length,
            examples:rule.nodes.slice(0,4).map(node=>({target:node.target.join(" "),reason:node.failureSummary?.slice(0,360)}))
        }));
        return {violations:compact(violations),incomplete:compact(incomplete)};
    });
    return {key,width,...result};
};
