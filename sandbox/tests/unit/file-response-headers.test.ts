/* eslint-disable @typescript-eslint/no-floating-promises -- node:test's describe/it return promises by design */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { fileResponseHeaders, isInertMimeType } from '../../src/file-response-headers.js';

describe('isInertMimeType', () => {
    it('treats plain text, JSON and non-SVG media as inert', () => {
        for (const type of [
            'text/plain',
            'text/markdown; charset=utf-8',
            'application/json',
            'image/png',
            'video/mp4',
        ]) {
            assert.equal(isInertMimeType(type), true, type);
        }
    });

    it('treats documents that can run script as active', () => {
        for (const type of [
            'text/html',
            'TEXT/HTML; charset=utf-8',
            'image/svg+xml',
            'application/xhtml+xml',
            'text/xml',
        ]) {
            assert.equal(isInertMimeType(type), false, type);
        }
        assert.equal(isInertMimeType('application/pdf'), false);
        assert.equal(isInertMimeType('application/octet-stream'), false);
    });
});

describe('fileResponseHeaders', () => {
    it('sends active types as a download', () => {
        assert.equal(fileResponseHeaders('text/html', false, 'report.html')['Content-Disposition'], 'attachment');
        assert.equal(fileResponseHeaders('image/svg+xml', false, 'badge.svg')['Content-Disposition'], 'attachment');
    });

    it('lets inert types render, without script or sniffing', () => {
        const headers = fileResponseHeaders('image/png', false, 'chart.png');
        assert.equal(headers['Content-Disposition'], undefined);
        assert.equal(headers['X-Content-Type-Options'], 'nosniff');
        assert.match(headers['Content-Security-Policy'], /sandbox/);
    });

    it('leaves the CSP off audio and video, which a sandboxed media page cannot play', () => {
        assert.equal(fileResponseHeaders('audio/wav', false, 'tone.wav')['Content-Security-Policy'], undefined);
        assert.equal(fileResponseHeaders('video/webm', false, 'clip.webm')['Content-Security-Policy'], undefined);
    });

    it('keeps the file name on an explicit download', () => {
        assert.equal(
            fileResponseHeaders('text/plain', true, 'notes.txt')['Content-Disposition'],
            'attachment; filename="notes.txt"',
        );
    });
});
