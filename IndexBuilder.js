const fs = require("fs");
const repo = process.env.GITHUB_REPOSITORY;
const branch = process.env.GITHUB_REF_NAME || "main";
if (!repo) throw new Error("Set GITHUB_REPOSITORY to user/repo");

const makeId = (text) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

const files = ["NovelExtensions", "MangaExtensions"].filter((dir) => fs.existsSync(dir))
    .flatMap((dir) => fs.readdirSync(dir).filter((f) => f.endsWith(".js")).map((f) => dir + "/" + f));

const index = files.flatMap((file) => {
    const code = fs.readFileSync(file, "utf8");
    const block = code.match(/const mangayomiSources = (\[[\s\S]*?\}\]);/);
    if (!block) throw new Error("No mangayomiSources in " + file);

    return new Function("return " + block[1])().map((source) => ({
        ...source,
        id: makeId("repo-js-" + source.lang + "." + source.name + (source.itemType === 2 ? "" : ".type" + source.itemType)),
        sourceCodeUrl: `https://raw.githubusercontent.com/${repo}/${branch}/${file}`,
        sourceCodeLanguage: 1,
        appMinVerReq: "",
        dateFormat: "",
        dateFormatLocale: "",
        hasCloudflare: false,
        isFullData: false
    }));
});

fs.writeFileSync("index.json", JSON.stringify(index, null, 2) + "\n");
