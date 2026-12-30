import { useState } from "react";

// A callback started in one mode always writes back to that mode, even if it
// finishes later. Restore can also target Sequence while Image is still open.
export function useModeField<T>(sequence: boolean, initial: T) {
  const imageField = useState(initial);
  const sequenceField = useState(initial);
  const [value, setValue] = sequence ? sequenceField : imageField;
  return [value, setValue, sequenceField[1]] as const;
}
