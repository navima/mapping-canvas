import { describe, expect, it } from "vitest";
import { createProject } from "../editor/model/createProject";
import { readProjectArchive, writeProjectArchive } from "./archive";

describe("project archive", () => {
  it("round-trips the versioned project document", async () => {
    const project = createProject("North coast");
    const archive = await writeProjectArchive(project);

    await expect(readProjectArchive(archive)).resolves.toEqual(project);
  });
});