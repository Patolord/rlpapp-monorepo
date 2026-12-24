import { StyleSheet, Text, View } from "react-native";

import { PhotoPicker } from "@/components/engenharia/photo-picker";
import { replacePhotos, visitPhotoUri, type VisitPhoto } from "@/lib/service-visits";
import { colors, type } from "@/lib/field-theme";

/** Fotos da visita, copiadas para o aparelho na hora em que são tiradas. */
export function VisitPhotosField({
  clientId,
  label,
  photos,
  onChange,
  error,
}: {
  clientId: string;
  label: string;
  photos: VisitPhoto[];
  onChange: (photos: VisitPhoto[]) => void;
  error?: string;
}) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <PhotoPicker uris={photos.map(visitPhotoUri)} onUrisChange={(uris) => onChange(replacePhotos(clientId, photos, uris))} />
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  label: { ...type.label, color: colors.text },
  error: { ...type.bodySm, color: colors.destructive },
});
