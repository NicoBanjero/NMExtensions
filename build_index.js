// Builds index.json from the mangayomiSources block of every file in novel/,
// so the version and addresses only need editing in the extension itself.
const fs = require("fs");
const repo = process.env.GITHUB_REPOSITORY;
const branch = process.env.GITHUB_REF_NAME || "main";
if (!repo) throw new Error("Set GITHUB_REPOSITORY to user/repo");

// A stable number per source. Renaming a source changes it.
const makeId = (text) => [...text].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

const index = fs.readdirSync("novel").filter((f) => f.endsWith(".js")).flatMap((file) => {
    const code = fs.readFileSync("novel/" + file, "utf8");
    const block = code.match(/const mangayomiSources = (\[[\s\S]*?\}\]);/);
    if (!block) throw new Error("No mangayomiSources in " + file);
    return JSON.parse(block[1]).map((source) => ({
        ...source,
        id: makeId("repo-js-" + source.lang + "." + source.name),
        sourceCodeUrl: `https://raw.githubusercontent.com/${repo}/${branch}/novel/${file}`,
        sourceCodeLanguage: 1,
        appMinVerReq: "",
        dateFormat: "",
        dateFormatLocale: "",
        hasCloudflare: false,
        isFullData: false
    }));
});

fs.writeFileSync("index.json", JSON.stringify(index, null, 2) + "\n");
