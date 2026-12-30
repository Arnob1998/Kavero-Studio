# Generation and Gallery

A generation can succeed even when saving one of its results fails.

## Language

**Generation output**

One result produced by a generation. Its identity stays the same when results are reordered or a save is retried.

**Gallery image**

A saved **generation output** in the owner's Gallery. Its reserved identity can exist before the save succeeds.

**Save receipt**

The reported state of the save for a particular **generation output** and **Gallery image**. A receipt for one output cannot confirm another.

**Save retry**

A new attempt to save the same **generation output** to its reserved **Gallery image** without requesting another generation.
_Avoid_ Regenerate, rerun

## Gallery and storage

**Gallery folder**

The **Gallery images** from one generation. A final output may finish saving while someone is viewing the folder.

**Save destination**

The storage location chosen for a save, including the original connected account or managed storage location. Changing the default location leaves existing files at their original destination.

**Gallery removal**

Removing an image or folder from Gallery. The owner can request file deletion as part of removal.

**File deletion**

Removing the stored image and its accompanying metadata from their **save destination**.

## Model capabilities

**Model capability**

An operation a model can perform, such as generating an image from text or editing a reference image. Unknown support means there is insufficient information to decide. Unsupported means the model cannot perform the operation.

**User-declared capability**

A **model capability** reported by a user that Kavero has yet to verify.

**Verified capability**

A **model capability** demonstrated by running the selected model and checking the result. Verification covers only the behavior and parameter values demonstrated by that run.

**Kavero-managed model**

A model whose catalog entry and verification evidence the Kavero team maintains.

**User-supplied model**

A model a user brings to Kavero from a source they choose. Registering it establishes no **verified capability**.

**Execution eligibility**

Whether Kavero can run a particular model with a supported runtime on the selected hardware. An eligible model may still have no **verified capability**.

**Registered model**

A model recorded for inspection and future use. Registration can be incomplete, and a registered model may be incompatible with the selected computer.

**Capability check**

A controlled run of the selected model for one operation. The result can establish support only for the behavior and parameter values that were actually checked.

**Inconclusive result**

A capability check that did not establish whether the requested behavior worked. The operation remains unavailable until a check demonstrates it.

**Context window**

The token budget a model can use for a request. Its size cannot be inferred from one successful prompt, a character limit, an image count or a maximum output length.
