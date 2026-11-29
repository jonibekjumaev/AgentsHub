import { BadRequestException } from '@nestjs/common';
import type { FileUpload } from 'graphql-upload';
import { voiceMaxBytes, voiceMimeTypes } from './config';
import { Message } from './enums/common.enum';

type Upload = Pick<FileUpload, 'mimetype' | 'createReadStream'>;

export type AudioUpload = { audio: Buffer; mimeType: string };

/** audio/webm;codecs=opus → audio/webm */
export const baseMimeType = (mimetype: string): string => mimetype.split(';')[0].trim().toLowerCase();

/**
 * D-56: reads a recording into memory, at most `maxBytes`. Nothing is written to disk: the bytes go to the
 * speech-to-text API and are dropped. The type is checked before reading; the stream is cut as soon as it passes the
 * limit, so a large upload is never held whole. Client mistakes are BAD_REQUEST with a stable message.
 */
export const readAudio = async (upload: Upload, maxBytes = voiceMaxBytes): Promise<AudioUpload> => {
	const mimeType = baseMimeType(upload.mimetype ?? '');
	if (!voiceMimeTypes.includes(mimeType)) throw new BadRequestException(Message.PROVIDE_AUDIO);

	const stream = upload.createReadStream();
	const chunks: Buffer[] = [];
	let size = 0;
	try {
		for await (const chunk of stream) {
			const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
			size += buffer.length;
			if (size > maxBytes) {
				stream.destroy();
				throw new BadRequestException(Message.AUDIO_TOO_LARGE);
			}
			chunks.push(buffer);
		}
	} catch (err) {
		if (err instanceof BadRequestException) throw err;
		// graphql-upload ends the stream with a 413 when the request passes its own (image) limit
		if ((err as { status?: number } | null)?.status === 413) throw new BadRequestException(Message.AUDIO_TOO_LARGE);
		throw new BadRequestException(Message.UPLOAD_FAILED);
	}
	if (!size) throw new BadRequestException(Message.UPLOAD_FAILED);
	return { audio: Buffer.concat(chunks), mimeType };
};
