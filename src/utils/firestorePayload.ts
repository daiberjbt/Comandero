// Strip absent optional fields before passing local records to Firestore.
// Preserve SDK sentinels, dates and other non-plain values; never mutate local records.
export function omitUndefinedFields<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((entry, index) => {
      if (entry === undefined) throw new Error('Registro inválido: elemento sin valor en posición ' + index);
      return omitUndefinedFields(entry);
    }) as T;
  }
  if (value !== null && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      return Object.fromEntries(Object.entries(value).filter(([,entry]) => entry !== undefined).map(([key,entry]) => [key,omitUndefinedFields(entry)])) as T;
    }
  }
  return value;
}
