import express from 'express';
import { config } from './config';
import { createProject, getProject, getShotList, listProjects, saveShotList } from './db';
import { callSheetTip, generateShotList, reviewShotList } from './features/shotlist';
import { critiqueDraft } from './features/script-chat';
import { draftCaption } from './mastra/agents';
import { mastra } from './mastra';

const app = express();
app.use(express.json({ limit: '1mb' }));

app.get('/projects', (_req, res) => {
  res.json(listProjects());
});

app.post('/projects', (req, res) => {
  const project = createProject(String(req.body.name ?? 'Untitled'), String(req.body.client ?? ''));
  res.status(201).json(project);
});

app.post('/projects/:id/shotlist', async (req, res) => {
  const project = getProject(req.params.id);
  if (!project) {
    res.status(404).json({ error: 'No such project.' });
    return;
  }
  const shots = await generateShotList(req.body);
  saveShotList(project.id, shots);
  res.json(shots);
});

app.post('/projects/:id/shotlist/review', async (req, res) => {
  const review = await reviewShotList(req.body.listText);
  res.json({ review, shots: getShotList(req.params.id).length });
});

app.post('/projects/:id/script/critique', async (req, res) => {
  const critique = await critiqueDraft(req.body.draft);
  res.json(critique);
});

app.post('/locations', async (req, res) => {
  const agent = mastra.getAgent('locationScout');
  const result = await agent.generate(`Scene: ${req.body.scene}
City: ${req.body.city}

Suggest three places where we could film this scene, with one line on each.`);
  res.json({ text: result.text });
});

app.post('/clips/:id/caption', async (req, res) => {
  const caption = await draftCaption(req.body.title, req.body.transcript);
  res.json({ caption });
});

app.get('/call-sheet/tip', async (_req, res) => {
  res.type('text/plain');
  for await (const piece of callSheetTip()) res.write(piece);
  res.end();
});

app.listen(config.port, () => {
  console.log(`Reelwright API on http://localhost:${config.port}`);
});
