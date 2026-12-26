// One Midjourney job stores a generation row per picture, but only the first
// row (output index 0) is submitted and charged. Admin lists and counts treat
// the job as one task by leaving out the rows of the other pictures.
export const countedTask = (alias = 'generations') => `NOT (COALESCE(${alias}.model_id, '') LIKE 'midjourney%'
  AND COALESCE(json_extract(${alias}.doc_json, '$.midjourneyOutputIndex'), 0) > 0)`;

// Any picture's id leads to the row that stands for its whole job.
export const countedTaskId = param => `COALESCE((SELECT json_extract(picture.doc_json, '$.midjourneyPrimaryId')
  FROM generations picture WHERE picture.id = ${param}), ${param})`;
