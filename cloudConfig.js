const cloudinary = require("cloudinary");
const multer = require("multer");

cloudinary.config({
    cloud_name: process.env.CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUD_API_KEY || process.env.CLOUDINARY_KEY,
    api_secret: process.env.CLOUD_API_SECRET || process.env.CLOUDINARY_SECRET,
});


const uploadLimits = {
    fileSize:5 * 1024 * 1024, fields:30, fieldSize:32 * 1024, files:5, parts:36
};
const upload = multer({storage:multer.memoryStorage(),limits:uploadLimits});

class ImageError extends Error {
    constructor(message) { super(message); this.statusCode=422; }
}

function validImage({buffer,mimetype}) {
    if (!buffer?.length) return false;
    if (mimetype==="image/jpeg") return buffer.subarray(0,3).toString("hex")==="ffd8ff";
    if (mimetype==="image/png") return buffer.subarray(0,8).toString("hex")==="89504e470d0a1a0a";
    if (mimetype==="image/webp") return buffer.subarray(0,4).toString()==="RIFF" && buffer.subarray(8,12).toString()==="WEBP";
    return false;
}

function parseImages(parser) {
    // Both plain HTML forms and clients supplying a CSRF header use this parser, once per request.
    const parsed=new WeakSet();
    return (req,res,next)=>{
        if (parsed.has(req)) return next();
        return parser(req,res,error=>{
            const files=req.files || (req.file ? [req.file] : []);
            if (error || files.some(file=>!validImage(file))) {
                const message = error?.code==="LIMIT_FILE_SIZE" ? "Choose photos up to 5 MB each." :
                    error ? "Check the photo count and form size." : "Upload valid JPEG, PNG or WebP photos.";
                return next(new ImageError(message));
            }
            parsed.add(req);
            next();
        });
    };
}

const productPhotos=parseImages(upload.array("product[images]",5));
const avatar=parseImages(upload.single("user[image]"));
function photoForm(req) {
    const role=req.session.user?.role;
    if (req.method==="POST") {
        if (req.path==="/api/auth/register") return avatar;
        if (role==="seller" && req.path==="/api/seller/products") return productPhotos;
    }
    if (role && req.method==="PUT") {
        if (req.path==="/api/user/profile") return avatar;
        if (role==="admin" && /^\/api\/admin\/users\/[a-f\d]{24}$/i.test(req.path)) return avatar;
        if (["seller","admin"].includes(role) && req.path.startsWith("/api/"+role+"/") &&
            /^\/api\/(seller|admin)\/products\/[a-f\d]{24}$/i.test(req.path)) return productPhotos;
    }
    return null;
}

function storeImage(file) {
    return new Promise((resolve,reject)=>{
        const fail = ()=>reject(new ImageError("Photo upload failed. Check media configuration or try a smaller photo."));
        const stream = cloudinary.v2.uploader.upload_stream({
            folder:"ShopKart", resource_type:"image", allowed_formats:["png","jpg","jpeg","webp"]
        },(error,result)=>{
            if (error || !result?.public_id || !result?.secure_url?.startsWith("https://")) return fail();
            resolve({filename:result.public_id,url:result.secure_url});
        });
        stream.on("error",fail);
        stream.end(file.buffer);
    }).catch(()=>{throw new ImageError("Photo upload failed. Check media configuration or try a smaller photo.");});
}

async function discardImages(images) {
    for (const {filename} of images) {
        if (!filename) continue;
        try { await cloudinary.v2.uploader.destroy(filename); }
        catch { console.error(JSON.stringify({event:"media_cleanup_failed"})); }
    }
}

// Keep external operations outside database retries. Never discard the previous
// images until their replacement has committed. An uncertain commit needs review.
async function withImages(files, save) {
    const images = [];
    try {
        for (const file of files || []) images.push(await storeImage(file));
        const {result,obsolete=[]} = await save(images);
        await discardImages(obsolete.filter(old=>!images.some(image=>image.filename===old.filename)));
        return result;
    } catch(error) {
        if (!error.hasErrorLabel?.("UnknownTransactionCommitResult")) await discardImages(images);
        throw error;
    }
}

module.exports = {
    cloudinary, uploadLimits, withImages, discardImages, ImageError,
    productPhotos,avatar,photoForm
};
