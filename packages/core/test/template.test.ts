import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderTemplate } from "../src/template";
import { CatalogEntrySchema } from "../src/schema";

let templateDir: string;
let outputRoot: string;

beforeEach(async () => {
  templateDir = await fs.mkdtemp(path.join(os.tmpdir(), "idp-template-src-"));
  outputRoot = await fs.mkdtemp(path.join(os.tmpdir(), "idp-template-out-"));

  await fs.writeFile(
    path.join(templateDir, "catalog-info.yaml.tmpl"),
    "name: {{name}}\nowner: {{owner}}\nlifecycle: {{lifecycle}}\n",
    "utf8",
  );
  await fs.mkdir(path.join(templateDir, "src"));
  await fs.writeFile(
    path.join(templateDir, "src", "index.ts.tmpl"),
    "// {{description}}\nexport const name = \"{{name}}\";\n",
    "utf8",
  );
  await fs.writeFile(path.join(templateDir, "README.md"), "# static file\n", "utf8");
});

afterEach(async () => {
  await fs.rm(templateDir, { recursive: true, force: true });
  await fs.rm(outputRoot, { recursive: true, force: true });
});

describe("renderTemplate", () => {
  it("substitutes variables and strips the .tmpl suffix", async () => {
    const outputDir = path.join(outputRoot, "new-service");
    const written = await renderTemplate(templateDir, outputDir, {
      name: "new-service",
      description: "A brand new service.",
      owner: "team-example",
      lifecycle: "experimental",
    });

    expect(written.sort()).toEqual(
      [
        path.join(outputDir, "catalog-info.yaml"),
        path.join(outputDir, "src", "index.ts"),
        path.join(outputDir, "README.md"),
      ].sort(),
    );

    const catalogInfo = await fs.readFile(
      path.join(outputDir, "catalog-info.yaml"),
      "utf8",
    );
    expect(yaml.load(catalogInfo)).toEqual({
      name: "new-service",
      owner: "team-example",
      lifecycle: "experimental",
    });

    const indexTs = await fs.readFile(path.join(outputDir, "src", "index.ts"), "utf8");
    expect(indexTs).toContain("A brand new service.");
    expect(indexTs).toContain('export const name = "new-service";');

    const readme = await fs.readFile(path.join(outputDir, "README.md"), "utf8");
    expect(readme).toBe("# static file\n");
  });

  it("escapes YAML-significant characters in substituted values so the output parses", async () => {
    await fs.writeFile(
      path.join(templateDir, "catalog-info.yaml.tmpl"),
      [
        "apiVersion: idp.dev/v1",
        "kind: Service",
        "metadata:",
        "  name: {{name}}",
        "  description: {{description}}",
        "spec:",
        "  lifecycle: {{lifecycle}}",
        "  owner: {{owner}}",
        "  dependsOn: {{dependsOnYaml}}",
        "",
      ].join("\n"),
      "utf8",
    );

    const outputDir = path.join(outputRoot, "orders-service");
    await renderTemplate(templateDir, outputDir, {
      name: "orders-service",
      description: "Handles orders: fast, reliable, and #1 in reviews.",
      owner: "team-orders",
      lifecycle: "experimental",
      dependsOnYaml: "[]",
    });

    const catalogInfo = await fs.readFile(path.join(outputDir, "catalog-info.yaml"), "utf8");
    const parsed = yaml.load(catalogInfo);
    const result = CatalogEntrySchema.safeParse(parsed);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.metadata.description).toBe(
        "Handles orders: fast, reliable, and #1 in reviews.",
      );
    }
  });

  it("escapes JSON-significant characters in substituted values so package.json parses", async () => {
    await fs.writeFile(
      path.join(templateDir, "package.json.tmpl"),
      [
        "{",
        '  "name": "{{name}}",',
        '  "version": "0.1.0",',
        '  "private": true,',
        '  "description": "{{description}}"',
        "}",
        "",
      ].join("\n"),
      "utf8",
    );

    const outputDir = path.join(outputRoot, "quote-test-service");
    await renderTemplate(templateDir, outputDir, {
      name: "quote-test-service",
      description: 'Handles "premium" orders',
      owner: "team-x",
      lifecycle: "experimental",
    });

    const packageJson = await fs.readFile(path.join(outputDir, "package.json"), "utf8");
    const parsed = JSON.parse(packageJson);
    expect(parsed.description).toBe('Handles "premium" orders');
  });

  it("escapes backslashes in substituted values so package.json parses", async () => {
    await fs.writeFile(
      path.join(templateDir, "package.json.tmpl"),
      ['{', '  "description": "{{description}}"', "}", ""].join("\n"),
      "utf8",
    );

    const outputDir = path.join(outputRoot, "backslash-test-service");
    await renderTemplate(templateDir, outputDir, {
      name: "backslash-test-service",
      description: "Handles C:\\orders\\ imports",
      owner: "team-x",
      lifecycle: "experimental",
    });

    const packageJson = await fs.readFile(path.join(outputDir, "package.json"), "utf8");
    const parsed = JSON.parse(packageJson);
    expect(parsed.description).toBe("Handles C:\\orders\\ imports");
  });

  it("escapes newlines in substituted values so a .ts comment can't be broken out of", async () => {
    const outputDir = path.join(outputRoot, "multiline-service");
    await renderTemplate(templateDir, outputDir, {
      name: "multiline-service",
      description: "line one\nexport function pwned(){return 1}\n// line three",
      owner: "team-platform",
      lifecycle: "experimental",
    });

    const indexTs = await fs.readFile(path.join(outputDir, "src", "index.ts"), "utf8");
    const lines = indexTs.split("\n");
    expect(lines[0].startsWith("//")).toBe(true);
    expect(indexTs).not.toContain("export function pwned(){return 1}");
  });

  it("escapes U+2028/U+2029 line terminators in substituted values so a .ts comment can't be broken out of", async () => {
    const outputDir = path.join(outputRoot, "line-separator-service");
    await renderTemplate(templateDir, outputDir, {
      name: "line-separator-service",
      description:
        "safe text console.log(\"INJECTED: \" + (1 + 1)); console.log(\"more\");",
      owner: "team-platform",
      lifecycle: "experimental",
    });

    const indexTs = await fs.readFile(path.join(outputDir, "src", "index.ts"), "utf8");
    const lines = indexTs.split("\n");
    expect(lines[0].startsWith("//")).toBe(true);
    expect(indexTs).not.toContain("console.log");
  });

  it("HTML-escapes substituted values in .html targets so markup can't be injected", async () => {
    await fs.writeFile(
      path.join(templateDir, "src", "index.html.tmpl"),
      "<!doctype html>\n<html>\n  <body>\n    <p>{{description}}</p>\n  </body>\n</html>\n",
      "utf8",
    );

    const outputDir = path.join(outputRoot, "xss-website");
    await renderTemplate(templateDir, outputDir, {
      name: "xss-website",
      description: "<script>alert(1)</script>",
      owner: "team-platform",
      lifecycle: "experimental",
    });

    const indexHtml = await fs.readFile(path.join(outputDir, "src", "index.html"), "utf8");
    expect(indexHtml).not.toContain("<script>alert(1)</script>");
    expect(indexHtml).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("refuses to overwrite an existing output directory", async () => {
    const outputDir = path.join(outputRoot, "existing-service");
    await fs.mkdir(outputDir, { recursive: true });

    await expect(
      renderTemplate(templateDir, outputDir, {
        name: "existing-service",
        description: "x",
        owner: "team-example",
        lifecycle: "experimental",
      }),
    ).rejects.toThrow(/already exists/);
  });

  it("throws when the template references an unknown variable", async () => {
    await fs.writeFile(
      path.join(templateDir, "extra.tmpl"),
      "{{unknownVariable}}",
      "utf8",
    );
    const outputDir = path.join(outputRoot, "broken-service");

    await expect(
      renderTemplate(templateDir, outputDir, {
        name: "broken-service",
        description: "x",
        owner: "team-example",
        lifecycle: "experimental",
      }),
    ).rejects.toThrow(/unknown variable/);
  });
});
