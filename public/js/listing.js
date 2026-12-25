(() => {
    const input = document.getElementById("listing-images");
    const error = document.getElementById("photo-error");
    const previews = document.getElementById("photo-previews");
    let urls = [];
    function render() {
        const files = Array.from(input.files);
        urls.forEach(url=>URL.revokeObjectURL(url));
        urls = [];
        previews.replaceChildren();
        error.textContent = files.length>5?"Choose at most 5 photos." :
            files.some(f=>f.size>5242880 || !["image/jpeg","image/webp","image/png"].includes(f.type)) ?
            "Check that every photo is a JPEG, WebP or PNG file up to 5 MB." : "";
        input.setCustomValidity(error.textContent);
        if (error.textContent) return;
        files.forEach((file,index)=>{
            const item = document.createElement("div");
            const img = new Image();
            img.src = URL.createObjectURL(file);
            img.alt = file.name;
            urls.push(img.src);
            item.append(img);
            const change = (label,cover)=>{
                const button = document.createElement("button");
                button.type = "button";
                button.className = "text-action btn";
                button.textContent = label;
                button.setAttribute("aria-label",label+" "+file.name);
                button.onclick = () => {
                    const next = new DataTransfer();
                    if (cover) next.items.add(file);
                    files.forEach((f,i)=>{ if(i!==index) next.items.add(f); });
                    input.files = next.files;
                    render();
                    input.focus();
                };
                item.append(button);
            };
            if (index) change("Make cover",true);
            else item.append("Cover");
            change("Remove",false);
            previews.append(item);
        });
    }
    input.addEventListener("change",render);
})();
