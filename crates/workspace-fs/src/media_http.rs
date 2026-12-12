use crate::{byte_range, MEDIA_RANGE_MAX_BYTES as CHUNK_BYTES};
use http::{Request, Response, StatusCode};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    path::Path,
};

fn response(status: StatusCode) -> http::response::Builder {
    Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header(
            "Access-Control-Expose-Headers",
            "Content-Range, Content-Length, Accept-Ranges",
        )
        .header("Accept-Ranges", "bytes")
}

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    response(status).body(Vec::new()).unwrap()
}

pub fn media_file_response(
    path: &Path,
    mime: &str,
    request: &Request<Vec<u8>>,
) -> std::io::Result<Response<Vec<u8>>> {
    if request.method() == "OPTIONS" {
        return Ok(response(StatusCode::NO_CONTENT)
            .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            .header("Access-Control-Allow-Headers", "Range")
            .body(Vec::new())
            .unwrap());
    }
    if request.method() != "GET" && request.method() != "HEAD" {
        return Ok(empty(StatusCode::METHOD_NOT_ALLOWED));
    }
    let mut file = File::open(path)?;
    let length = file.metadata()?.len();
    if request.method() == "HEAD" || length == 0 {
        return Ok(response(StatusCode::OK)
            .header("Content-Type", mime)
            .header("Content-Length", length)
            .body(Vec::new())
            .unwrap());
    }
    let range = request.headers().get("range");
    let (start, end) = if let Some(header) = range {
        match header
            .to_str()
            .ok()
            .and_then(|value| byte_range(value, length))
        {
            Some(range) => range,
            None => {
                return Ok(response(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header("Content-Range", format!("bytes */{length}"))
                    .body(Vec::new())
                    .unwrap())
            }
        }
    } else {
        if length > CHUNK_BYTES {
            return Ok(empty(StatusCode::BAD_REQUEST));
        }
        (0, length - 1)
    };
    let size = (end - start + 1) as usize;
    let mut bytes = vec![0; size];
    file.seek(SeekFrom::Start(start))?;
    file.read_exact(&mut bytes)?;
    let mut builder = response(if range.is_some() {
        StatusCode::PARTIAL_CONTENT
    } else {
        StatusCode::OK
    })
    .header("Content-Type", mime)
    .header("Content-Length", size);
    if range.is_some() {
        builder = builder.header("Content-Range", format!("bytes {start}-{end}/{length}"));
    }
    Ok(builder.body(bytes).unwrap())
}
