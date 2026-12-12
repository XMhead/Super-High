use super::*;

pub struct MediaFile {
    pub url: String,
    task: tokio::task::JoinHandle<()>,
}

impl MediaFile {
    pub fn start(path: PathBuf, token: &str) -> io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        listener.set_nonblocking(true)?;
        let authority = listener.local_addr()?.to_string();
        let route = format!("/media/{token}");
        let url = format!("http://{authority}{route}");
        let listener = tokio::net::TcpListener::from_std(listener)?;
        let path = Arc::new(path);
        let task = tokio::spawn(async move {
            let mut connections = tokio::task::JoinSet::new();
            while let Ok((stream, _)) = listener.accept().await {
                while connections.try_join_next().is_some() {}
                let (authority, route, path) = (authority.clone(), route.clone(), path.clone());
                connections.spawn(async move {
                    let _ = http1::Builder::new()
                        .timer(TokioTimer::new())
                        .header_read_timeout(Duration::from_secs(5))
                        .serve_connection(
                            TokioIo::new(stream),
                            service_fn(move |request: Request<Incoming>| {
                                let valid = request
                                    .headers()
                                    .get(header::HOST)
                                    .and_then(|value| value.to_str().ok())
                                    == Some(authority.as_str())
                                    && request.uri().path() == route
                                    && request.uri().query().is_none();
                                let path = path.clone();
                                async move {
                                    let mut response = if !valid {
                                        plain(StatusCode::NOT_FOUND, "Not found")
                                    } else if request.method() == Method::OPTIONS {
                                        response(StatusCode::NO_CONTENT).body(empty()).unwrap()
                                    } else if !matches!(
                                        *request.method(),
                                        Method::GET | Method::HEAD
                                    ) {
                                        plain(
                                            StatusCode::METHOD_NOT_ALLOWED,
                                            "Method not supported",
                                        )
                                    } else {
                                        match tokio::fs::File::open(path.as_path()).await {
                                            Ok(file) => {
                                                serve_file(
                                                    path.as_path(),
                                                    file,
                                                    request.method() == Method::HEAD,
                                                    request.headers().get(header::RANGE),
                                                )
                                                .await
                                            }
                                            Err(_) => {
                                                plain(StatusCode::NOT_FOUND, "File not found")
                                            }
                                        }
                                    };
                                    if valid {
                                        for (key, value) in [
                                            ("access-control-allow-origin", "*"),
                                            ("access-control-allow-headers", "Range"),
                                            ("access-control-allow-private-network", "true"),
                                            ("access-control-allow-methods", "GET, HEAD, OPTIONS"),
                                            (
                                                "access-control-expose-headers",
                                                "Accept-Ranges, Content-Length, Content-Range",
                                            ),
                                        ] {
                                            response
                                                .headers_mut()
                                                .insert(key, HeaderValue::from_static(value));
                                        }
                                    }
                                    Ok::<_, Infallible>(response)
                                }
                            }),
                        )
                        .await;
                });
            }
        });
        Ok(Self { url, task })
    }
}

impl Drop for MediaFile {
    fn drop(&mut self) {
        self.task.abort();
    }
}
