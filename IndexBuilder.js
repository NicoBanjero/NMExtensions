const fs = require("fs");
const repo = process.env.GITHUB_REPOSITORY;
const branch = process.env.GITHUB_REF_NAME || "main";
if (!repo) throw new Error("Set GITHUB_REPOSITORY to user/repo");

const makeId = (text) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

// ugh, due to reasons I had to seperate the index to hold Novel and Manga seperate. 
// Theoretically it shouldve worked and it did work to keep it as one index, on pc only tho.
// The app on mobile devices would not load the index properly, so I had to seperate it. 
const Indexes = [
    { folder: "NovelExtensions", output: "NovelIndex.json" },
    { folder: "MangaExtensions", output: "MangaIndex.json" }
];

for (const { folder, output } of Indexes) {
    const files = fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.endsWith(".js")).map((f) => folder + "/" + f) : [];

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

    fs.writeFileSync(output, JSON.stringify(index, null, 2) + "\n");
}
