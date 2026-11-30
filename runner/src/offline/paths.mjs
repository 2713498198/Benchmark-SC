import {isAbsolute,relative} from 'node:path';

export function hostPathFor(localPath, localRoot, hostRoot) {
  if (!hostRoot) return localPath;
  const relativePath = relative(localRoot, localPath);
  if (!relativePath || relativePath === '.') {
    return String(hostRoot).replaceAll('\\','/').replace(/\/+$/,'');
  }
  if (isAbsolute(relativePath) || relativePath.startsWith('..')) {
    throw new Error(`离线工作区不在结果目录内：${localPath}`);
  }
  const prefix = String(hostRoot).replaceAll('\\','/').replace(/\/+$/,'');
  return `${prefix}/${relativePath.replaceAll('\\','/')}`;
}
