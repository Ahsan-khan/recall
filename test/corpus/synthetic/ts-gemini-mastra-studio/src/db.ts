import { randomUUID } from 'node:crypto';

export interface Project {
  id: string;
  name: string;
  client: string;
  createdAt: string;
}

export interface Shot {
  number: number;
  framing: 'wide' | 'medium' | 'close';
  subject: string;
  action: string;
  notes: string;
}

const projects = new Map<string, Project>();
const shotLists = new Map<string, Shot[]>();

export function createProject(name: string, client: string): Project {
  const project: Project = { id: randomUUID(), name, client, createdAt: new Date().toISOString() };
  projects.set(project.id, project);
  return project;
}

export function listProjects(): Project[] {
  return [...projects.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function getProject(id: string): Project | undefined {
  return projects.get(id);
}

export function saveShotList(projectId: string, shots: Shot[]): void {
  shotLists.set(projectId, shots);
}

export function getShotList(projectId: string): Shot[] {
  return shotLists.get(projectId) ?? [];
}
