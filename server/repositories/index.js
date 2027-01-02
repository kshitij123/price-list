/**
 * Picks the data sources (JSON files or Netlify Blobs) by config.dataSource.
 * Both hosts (server/index.js, netlify/functions/api.mjs) go through here.
 */
import path from 'node:path';
import { JsonProductRepository } from './JsonProductRepository.js';
import { JsonQuoteRepository } from './JsonQuoteRepository.js';
import { BlobProductRepository } from './BlobProductRepository.js';
import { BlobQuoteRepository } from './BlobQuoteRepository.js';
import { JsonSarvamUsageRepository } from './JsonSarvamUsageRepository.js';
import { BlobSarvamUsageRepository } from './BlobSarvamUsageRepository.js';
import { GistSarvamUsageRepository } from './GistSarvamUsageRepository.js';

/**
 * Sarvam-usage repository for the JSON (Node) host: Gist-backed when
 * USAGE_GIST_ID+GITHUB_TOKEN are set (ephemeral-disk hosts like Render
 * free, where the local JSON file would vanish on redeploy), otherwise a
 * local JSON file (config.usagePath, or sarvam-usage.json beside the quotes).
 */
function createUsageRepo(config) {
  return (config.usageGistId && config.githubToken)
    ? new GistSarvamUsageRepository({ gistId: config.usageGistId, token: config.githubToken })
    : new JsonSarvamUsageRepository(path.resolve(config.usagePath || path.join(path.dirname(config.quotesPath), 'sarvam-usage.json')));
}

/**
 * Picks the data sources.
 *   json           files in data/ (Node server with a disk)
 *   netlify-blobs  Netlify Blobs (the Netlify Function passes in the store and the seed catalog)
 */
function createRepositories(config, { blobStore, seed } = {}) {
  switch (config.dataSource) {
    case 'json':
      return {
        products: new JsonProductRepository(path.resolve(config.catalogPath)),
        quotes: new JsonQuoteRepository(path.resolve(config.quotesPath)),
        usage: createUsageRepo(config),
      };
    case 'netlify-blobs': {
      if (!blobStore) throw new Error('DATA_SOURCE netlify-blobs needs a Blobs store');
      return {
        products: new BlobProductRepository(blobStore, { seed }),
        quotes: new BlobQuoteRepository(blobStore),
        usage: new BlobSarvamUsageRepository(blobStore),
      };
    }
    default:
      throw new Error(`Unknown DATA_SOURCE "${config.dataSource}"`);
  }
}

export { createRepositories, createUsageRepo };
