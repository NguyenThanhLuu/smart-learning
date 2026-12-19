import { lookup } from 'node:dns';
import { once } from 'node:events';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';

import { ApiError } from '../utils/api-error.js';

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const blockedAddresses = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10],
  ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blockedAddresses.addSubnet(network, prefix, 'ipv4');

function validatePdfUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw new ApiError(400, 'Enter a valid PDF URL.'); }
  if (url.protocol !== 'https:' || url.port && url.port !== '443' ||
      url.username || url.password || isIP(url.hostname) || url.hostname === 'localhost' ||
      url.hostname.endsWith('.local')) {
    throw new ApiError(400, 'Use a public HTTPS URL for the PDF.');
  }
  return url;
}

export function publicLookup(hostname, options, callback, resolve = lookup) {
  resolve(hostname, { family: 4, all: true }, (error, addresses) => {
    if (error) {
      callback(new ApiError(422, 'This PDF link could not be reached. Check the link and try again.'));
      return;
    }
    const publicAddress = (Array.isArray(addresses) ? addresses : [])
      .find(({ address } = {}) => isIP(address) === 4 && !blockedAddresses.check(address, 'ipv4'));
    if (!publicAddress) {
      callback(new ApiError(422, 'This PDF link must point to a public server.'));
      return;
    }
    if (options?.all) callback(null, [publicAddress]);
    else callback(null, publicAddress.address, 4);
  });
}

async function openPdfResource(value, redirects = 0) {
  const url = validatePdfUrl(value);
  let upstream;
  try {
    upstream = await new Promise((resolve, reject) => {
      const request = https.get(url, {
        lookup: publicLookup,
        headers: { Accept: 'application/pdf', 'Accept-Encoding': 'identity' },
      }, resolve);
      request.setTimeout(20_000, () => request.destroy(new ApiError(504, 'The PDF server took too long to respond.')));
      request.on('error', reject);
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(502, 'The PDF link could not be opened. Check that it is public and try again.');
  }
  if ([301, 302, 303, 307, 308].includes(upstream.statusCode)) {
    upstream.resume();
    if (redirects >= MAX_REDIRECTS || !upstream.headers.location) {
      throw new ApiError(422, 'The PDF link has too many redirects.');
    }
    let nextUrl;
    try { nextUrl = new URL(upstream.headers.location, url).href; }
    catch { throw new ApiError(422, 'The PDF link redirects to an invalid address.'); }
    return openPdfResource(nextUrl, redirects + 1);
  }
  if (upstream.statusCode !== 200) {
    upstream.resume();
    throw new ApiError(422, 'The PDF could not be downloaded from this link.');
  }
  const length = Number(upstream.headers['content-length']);
  if (Number.isFinite(length) && length > MAX_PDF_BYTES) {
    upstream.destroy();
    throw new ApiError(413, 'This PDF is larger than 25 MB.');
  }
  return { upstream, length };
}

export async function downloadPdfResource(request, response) {
  const { upstream, length } = await openPdfResource(request.body.url);
  let size = 0;
  let firstBytes = Buffer.alloc(0);
  response.on('close', () => upstream.destroy());
  try {
    for await (const chunk of upstream) {
      size += chunk.length;
      if (size > MAX_PDF_BYTES) throw new ApiError(413, 'This PDF is larger than 25 MB.');
      let output = chunk;
      if (firstBytes.length < 5) {
        firstBytes = Buffer.concat([firstBytes, chunk]);
        if (firstBytes.length < 5) continue;
        if (firstBytes.toString('ascii', 0, 5) !== '%PDF-') {
          throw new ApiError(422, 'The link does not contain a PDF file.');
        }
        response.setHeader('Content-Type', 'application/pdf');
        if (length > 0) response.setHeader('Content-Length', length);
        output = firstBytes;
      }
      if (!response.write(output)) await once(response, 'drain');
    }
    if (firstBytes.length < 5) throw new ApiError(422, 'The PDF file is empty.');
    response.end();
  } catch (error) {
    upstream.destroy();
    if (response.headersSent) response.destroy(error);
    else throw error instanceof ApiError
      ? error : new ApiError(502, 'The PDF download stopped unexpectedly. Please try again.');
  }
}
