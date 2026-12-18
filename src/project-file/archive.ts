import JSZip from "jszip";
import { parseProjectDocument, type ProjectDocument } from "../editor/model/document";

const projectEntry = "project.json";

export async function writeProjectArchive(document: ProjectDocument): Promise<Blob> {
  const validatedDocument = parseProjectDocument(document);
  const archive = new JSZip();
  archive.file(projectEntry, JSON.stringify(validatedDocument, null, 2));
  return archive.generateAsync({ type: "blob", mimeType: "application/zip" });
}

export async function readProjectArchive(file: Blob): Promise<ProjectDocument> {
  const archive = await JSZip.loadAsync(file);
  const entries = Object.keys(archive.files);
  if (entries.some((path) => path !== projectEntry && !path.startsWith("assets/"))) {
    throw new Error("Project archive contains an unsupported file path");
  }

  const projectFile = archive.file(projectEntry);
  if (!projectFile) {
    throw new Error("Project archive is missing project.json");
  }

  const projectData: unknown = JSON.parse(await projectFile.async("text"));
  return parseProjectDocument(projectData);
}