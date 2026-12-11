import type {
  CreateReadStreamOptions,
  CreateWriteStreamOptions,
  DeleteFileOptions,
  DeleteFilesOptions,
  DownloadOptions,
  FileExistsOptions,
  FileMetadata,
  FileOptions,
  GetFileMetadataOptions,
  GetFilesOptions,
  GetFilesResponse,
  MoveOptions,
  PreconditionOptions,
  SaveOptions,
  Storage,
  StorageOptions,
} from '@google-cloud/storage';

import type {
  FileStorageDeleteDir,
  FileStorageDeleteFile,
  FileStorageDeleteMany,
  FileStorageDownloadFile,
  FileStorageDownloadStream,
  FileStorageFileExists,
  FileStorageGetFileMeta,
  FileStorageMoveFile,
  FileStorageReadDir,
  FileStorageUploadFile,
  FileStorageUploadStream,
} from './file-storage.types';

export interface FileStorageGoogleSetup {
  /** Additional client settings; explicit setup fields take precedence. */
  clientOptions?: StorageOptions;
  maxPayloadSize: number;
  projectId?: string;
  bucketName: string;
  keyFilename?: string;
}

export interface FileStorageGoogleConfig {
  storage: Storage;
  bucket: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

export interface FileStorageGoogleFileExists extends FileStorageFileExists {
  options?: FileExistsOptions & FileOptions;
}

export interface FileStorageGoogleMoveFile extends FileStorageMoveFile {
  options?: FileOptions & MoveOptions;
}

export interface FileStorageGoogleUploadFile extends FileStorageUploadFile {
  options?: FileOptions & SaveOptions;
}

export interface FileStorageGoogleUploadStream extends FileStorageUploadStream {
  options?: CreateWriteStreamOptions & FileOptions;
}

export interface FileStorageGoogleDownloadFile extends FileStorageDownloadFile {
  options?: DownloadOptions & FileOptions;
}

export interface FileStorageGoogleDownloadStream extends FileStorageDownloadStream {
  options?: CreateReadStreamOptions & FileOptions;
}

export interface FileStorageGoogleDeleteFile extends FileStorageDeleteFile {
  options?: DeleteFileOptions & PreconditionOptions & FileOptions;
}

export interface FileStorageGoogleGetFileMeta extends FileStorageGetFileMeta {
  options?: GetFileMetadataOptions & FileOptions;
}

export type FileStorageGoogleGetFileMetaOutput = FileMetadata;

export interface FileStorageGoogleDeleteDir extends FileStorageDeleteDir {
  options?: Omit<DeleteFilesOptions, 'prefix'> & FileOptions;
}

export interface FileStorageGoogleReadDir<R = string[]> extends FileStorageReadDir<R, GetFilesResponse> {
  options?: Omit<GetFilesOptions, 'prefix'> & FileOptions;
}

export interface FileStorageGoogleDeleteMany extends FileStorageDeleteMany {
  options?: PreconditionOptions & Pick<FileOptions, 'generation' | 'userProject'>;
}
