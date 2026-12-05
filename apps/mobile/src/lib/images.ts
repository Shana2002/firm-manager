import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

async function compress(uri: string, width: number | undefined): Promise<string> {
  const actions = width && width > 1600 ? [{ resize: { width: 1600 } }] : [];
  const result = await manipulateAsync(uri, actions, {
    compress: 0.75,
    format: SaveFormat.JPEG,
  });

  return result.uri;
}

export async function pickFromLibrary(): Promise<string[]> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

  if (!permission.granted) {
    throw new Error('Photo library permission is required');
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    quality: 1,
  });

  if (result.canceled) {
    return [];
  }

  return Promise.all(result.assets.map((asset) => compress(asset.uri, asset.width)));
}

export async function takePhoto(): Promise<string | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();

  if (!permission.granted) {
    throw new Error('Camera permission is required');
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 1,
  });

  if (result.canceled || !result.assets[0]) {
    return null;
  }

  return compress(result.assets[0].uri, result.assets[0].width);
}
