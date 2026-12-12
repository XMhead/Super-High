mod clipboard;
mod directory;
mod instructions;
mod media;
mod media_http;
mod office;
mod shell;
mod operations;
pub mod pasted_image;
pub mod pasted_text;
mod text;

pub use directory::{list_directory, normalize_open_path_input, normalize_path, DirectoryListing, FileEntry, FileEntryType};
pub use instructions::{GlobalInstructionFile, discover_global_instruction_files};
pub use media::{byte_range, image_mime_type, media_mime_type, read_image_as_data_url, save_image_data_url, validate_video_for_preview, MEDIA_RANGE_MAX_BYTES};
pub use media_http::media_file_response;
pub use office::{MAX_OFFICE_FILE_BYTES, read_office_file_base64};
pub use shell::open_file_with_app;
pub use text::{
    is_binary_control, read_text_file, read_text_file_with_encoding, write_text_file,
    write_text_file_with_encoding, TextFileContent, TextFileSnapshot, MAX_MODEL_FILE_BYTES, MAX_TEXT_FILE_BYTES,
    TEXT_PROBE_BYTES,
};

pub use clipboard::{
    clipboard_replace_image_extension_supported, copy_files_to_clipboard,
    replace_image_from_clipboard,
};
pub use operations::{
    copy_paths_to_directory, create_directory, create_empty_file, delete_path,
    move_paths_to_directory, rename_path, FileOperationResult,
};
