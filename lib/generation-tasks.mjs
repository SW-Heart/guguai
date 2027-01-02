// One Midjourney job stores a generation row per picture, but only the first
// row (output index 0) is submitted and charged. Admin lists and counts treat
// the job as one task by leaving out the rows of the other pictures.
//
// The other pictures are looked up through idx_gen_other_pictures. Checking the
// JSON of every row instead reads the whole table, and the service stands still
// for seconds when it has to come from disk. The condition must match the index
// word for word.
export const otherPicture = "COALESCE(model_id, '') LIKE 'midjourney%' AND COALESCE(json_extract(doc_json, '$.midjourneyOutputIndex'), 0) > 0";
export const countedTask = (alias = 'generations') => `${alias}.id NOT IN (SELECT id FROM generations WHERE ${otherPicture})`;

// Any picture's id leads to the row that stands for its whole job.
export const countedTaskId = param => `COALESCE((SELECT json_extract(picture.doc_json, '$.midjourneyPrimaryId')
  FROM generations picture WHERE picture.id = ${param}), ${param})`;
