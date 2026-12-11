/**
 * What a quote line or job makes: a part record, or a freeform item typed in on the spot
 * (a part number, if any, and a description). Screens use this one shape for both.
 */
export type Item = {
  /** The part record's id; null for a freeform item. */
  id: string | null;
  partNumber: string;
  revision: string;
  description: string;
  /** The part's product class name, if it has one. */
  productClass: string | null;
  freeform: boolean;
};

type Source = {
  part: { id?: string; partNumber: string; revision: string; description: string; productClass?: { name: string } | null } | null;
  freeformNumber: string | null;
  freeformDescription: string | null;
};

export function itemOf(x: Source): Item {
  if (x.part) {
    return {
      id: x.part.id ?? null,
      partNumber: x.part.partNumber,
      revision: x.part.revision,
      description: x.part.description,
      productClass: x.part.productClass?.name ?? null,
      freeform: false,
    };
  }
  return {
    id: null,
    partNumber: x.freeformNumber ?? "",
    revision: "",
    description: x.freeformDescription ?? "",
    productClass: null,
    freeform: true,
  };
}
