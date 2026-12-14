import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface ReadmeFileSnapshot {
  content: string;
  sha: string;
}

export interface CommitReadmeInput {
  content: string;
  expectedSha?: string | null;
  commitMessage: string;
}

export interface CommitReadmeResult {
  commitSha: string;
  blobSha: string;
}

export class GitConflictError extends Error {
  constructor(message = 'Conflit de version détecté lors de la mise à jour du README.md') {
    super(message);
    this.name = 'GitConflictError';
  }
}

export interface GitProvider {
  readReadme(): Promise<ReadmeFileSnapshot>;
  writeReadme(input: CommitReadmeInput): Promise<CommitReadmeResult>;
}

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Local filesystem provider for direct README.md management (atomic temp-file rename).
 * Supports both absolute paths and portable workspace-relative paths (e.g. "shops/mara-store/README.md").
 */
export class LocalFileGitProvider implements GitProvider {
  private readonly resolvedPath: string;

  constructor(filePath: string) {
    this.resolvedPath = path.isAbsolute(filePath)
      ? filePath
      : path.resolve(process.cwd(), '..', filePath);
  }

  async readReadme(): Promise<ReadmeFileSnapshot> {
    const content = await fs.readFile(this.resolvedPath, 'utf8');
    return { content, sha: sha256(content) };
  }

  async writeReadme(input: CommitReadmeInput): Promise<CommitReadmeResult> {
    const current = await this.readReadme();
    if (input.expectedSha && current.sha !== input.expectedSha) {
      throw new GitConflictError('Le fichier README.md local a été modifié entre-temps.');
    }
    const dir = path.dirname(this.resolvedPath);
    const tmpPath = path.join(dir, `.readme-sync-${crypto.randomUUID()}.tmp`);
    await fs.writeFile(tmpPath, input.content, 'utf8');
    await fs.rename(tmpPath, this.resolvedPath);
    const nextSha = sha256(input.content);
    return { commitSha: nextSha, blobSha: nextSha };
  }
}

export interface GitHubProviderConfig {
  repoFullName: string; // owner/repo
  branch: string;
  readmePath: string;
  token: string;
  committerName: string;
  committerEmail: string;
}

/**
 * Real GitHub REST API Contents provider (zero mocks).
 */
export class GitHubRestProvider implements GitProvider {
  private readonly owner: string;
  private readonly repo: string;

  constructor(private readonly cfg: GitHubProviderConfig) {
    const [owner, repo] = cfg.repoFullName.split('/');
    if (!owner || !repo) {
      throw new Error(`Nom de dépôt GitHub invalide : ${cfg.repoFullName} (attendu: owner/repo)`);
    }
    if (!cfg.token) {
      throw new Error('GITHUB_TOKEN non configuré pour la synchronisation GitHub.');
    }
    this.owner = owner;
    this.repo = repo;
  }

  private get headers(): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${this.cfg.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'mara-boutique-sync',
    };
  }

  async readReadme(): Promise<ReadmeFileSnapshot> {
    const encodedPath = this.cfg.readmePath
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    const url = `https://api.github.com/repos/${this.owner}/${this.repo}/contents/${encodedPath}?ref=${encodeURIComponent(this.cfg.branch)}`;
    const res = await fetch(url, { headers: this.headers });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`GitHub read failed (${res.status}): ${body}`);
    }
    const json = (await res.json()) as { content: string; sha: string; encoding: string };
    const content =
      json.encoding === 'base64'
        ? Buffer.from(json.content.replace(/\n/g, ''), 'base64').toString('utf8')
        : json.content;
    return { content, sha: json.sha };
  }

  async writeReadme(input: CommitReadmeInput): Promise<CommitReadmeResult> {
    const encodedPath = this.cfg.readmePath
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    const url = `https://api.github.com/repos/${this.owner}/${this.repo}/contents/${encodedPath}`;
    const res = await fetch(url, {
      method: 'PUT',
      headers: { ...this.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: input.commitMessage,
        content: Buffer.from(input.content, 'utf8').toString('base64'),
        sha: input.expectedSha ?? undefined,
        branch: this.cfg.branch,
        committer: {
          name: this.cfg.committerName,
          email: this.cfg.committerEmail,
        },
      }),
    });

    if (res.status === 409 || res.status === 422) {
      throw new GitConflictError(`Conflit GitHub HTTP ${res.status} lors du commit sortant.`);
    }
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`GitHub write failed (${res.status}): ${body}`);
    }

    const json = (await res.json()) as {
      commit: { sha: string };
      content: { sha: string };
    };
    return {
      commitSha: json.commit.sha,
      blobSha: json.content.sha,
    };
  }
}

export function buildGitProviderForShop(
  shop: {
    gitProvider: string;
    localReadmePath: string | null;
    repoFullName: string | null;
    defaultBranch: string;
    readmePath: string;
  },
  env: {
    GITHUB_TOKEN: string;
    GITHUB_BOT_COMMITTER_NAME: string;
    GITHUB_BOT_COMMITTER_EMAIL: string;
  }
): GitProvider {
  if (shop.gitProvider === 'GITHUB') {
    if (!shop.repoFullName) {
      throw new Error('repoFullName manquant pour cette boutique GitHub.');
    }
    return new GitHubRestProvider({
      repoFullName: shop.repoFullName,
      branch: shop.defaultBranch,
      readmePath: shop.readmePath,
      token: env.GITHUB_TOKEN,
      committerName: env.GITHUB_BOT_COMMITTER_NAME,
      committerEmail: env.GITHUB_BOT_COMMITTER_EMAIL,
    });
  }

  if (!shop.localReadmePath) {
    throw new Error('localReadmePath manquant pour cette boutique en mode LOCAL_FILE.');
  }
  return new LocalFileGitProvider(shop.localReadmePath);
}
